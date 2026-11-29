import re
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import desc
from sqlalchemy.orm import Session

from app.audit.service import record_audit_event
from app.auth.security import get_current_user, require_roles
from app.cryptography.keys import (
    KEY_STATUS_REVOKED,
    get_active_signing_key,
    revoke_signing_key,
    rotate_signing_key,
)
from app.database.models import Notification, Organization, OrganizationMember, SigningKey, User
from app.database.session import get_db
from app.organizations.service import (
    ORG_ROLES,
    get_active_membership,
    get_any_membership,
    require_active_membership,
    require_org_admin,
)

router = APIRouter(prefix="/api/v1/organizations", tags=["Organizations"])

MEMBER_ROLES = {"ADMIN", "SIGNER", "HR_VIEWER"}
ORG_VERIFICATION_STATUSES = {"VERIFIED", "REJECTED", "SUSPENDED"}
DOMAIN_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")


class CreateOrgRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    domain: str = Field(min_length=4, max_length=200)
    official_email: EmailStr
    website: Optional[str] = Field(default=None, max_length=500)
    registration_identifier: Optional[str] = Field(default=None, max_length=120)
    country: str = Field(default="India", max_length=100)
    organization_type: str = Field(default="PRIVATE_COMPANY", max_length=64)

    @field_validator("domain")
    @classmethod
    def _valid_domain(cls, value: str) -> str:
        domain = value.lower().strip()
        if not DOMAIN_RE.match(domain):
            raise ValueError("Enter a bare domain such as acme.in (no scheme or path)")
        return domain


class VerifyOrgRequest(BaseModel):
    organization_id: str
    status: str = "VERIFIED"
    verification_evidence: str = Field(min_length=5, max_length=2000)


class InviteMemberRequest(BaseModel):
    email: EmailStr
    member_role: str = Field(default="SIGNER")
    can_sign_offers: Optional[bool] = None


class UpdateMemberRequest(BaseModel):
    membership_status: Optional[str] = None
    can_sign_offers: Optional[bool] = None
    member_role: Optional[str] = None


class RevokeKeyRequest(BaseModel):
    reason: str = Field(min_length=5, max_length=500)


def serialize_org(org: Organization, *, private: bool = False) -> dict:
    data = {
        "id": org.id,
        "name": org.name,
        "domain": org.domain,
        "website": org.website,
        "country": org.country,
        "organization_type": org.organization_type,
        "verification_status": org.verification_status,
        "verified_at": org.verified_at,
    }
    if private:
        data.update(
            {
                "official_email": org.official_email,
                "registration_identifier": org.registration_identifier,
                "created_at": org.created_at,
            }
        )
    return data


def _serialize_member(db: Session, m: OrganizationMember) -> dict:
    u = db.query(User).filter(User.id == m.user_id).first()
    return {
        "id": m.id,
        "user_id": m.user_id,
        "email": u.email if u else "",
        "full_name": u.full_name if u else "",
        "member_role": m.member_role,
        "membership_status": m.membership_status,
        "can_sign_offers": m.can_sign_offers,
        "created_at": m.created_at,
    }


def serialize_signing_key(k: SigningKey) -> dict:
    # encrypted_private_key is deliberately never included.
    return {
        "id": k.id,
        "key_id": k.key_id,
        "organization_id": k.organization_id,
        "public_key": k.public_key,
        "algorithm": k.algorithm,
        "status": k.status,
        "created_at": k.created_at,
        "activated_at": k.activated_at,
        "rotated_at": k.rotated_at,
        "revoked_at": k.revoked_at,
        "revocation_reason": k.revocation_reason,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def create_organization(
    payload: CreateOrgRequest,
    current_user: User = Depends(require_roles("COMPANY_ADMIN")),
    db: Session = Depends(get_db),
):
    if get_any_membership(db, current_user.id):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="User already belongs to an organization")

    duplicate = (
        db.query(Organization)
        .filter(Organization.domain == payload.domain, Organization.verification_status != "REJECTED")
        .first()
    )
    if duplicate:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An organization is already registered for this domain",
        )

    org = Organization(
        name=payload.name.strip(),
        domain=payload.domain,
        official_email=payload.official_email.lower().strip(),
        website=payload.website,
        registration_identifier=payload.registration_identifier,
        country=payload.country,
        organization_type=payload.organization_type,
        verification_status="PENDING",
    )
    db.add(org)
    db.flush()

    db.add(
        OrganizationMember(
            organization_id=org.id,
            user_id=current_user.id,
            member_role="ADMIN",
            membership_status="ACTIVE",
            can_sign_offers=True,
            invited_by=current_user.id,
        )
    )
    record_audit_event(
        db,
        action="ORGANIZATION_CREATED",
        resource_type="organization",
        resource_id=org.id,
        actor_id=current_user.id,
        organization_id=org.id,
        event_metadata={"name": org.name, "domain": org.domain},
    )
    db.commit()
    db.refresh(org)
    return serialize_org(org, private=True)


@router.get("")
def list_organizations_for_review(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    current_user: User = Depends(require_roles("MODERATOR")),
    db: Session = Depends(get_db),
):
    q = db.query(Organization)
    if status_filter:
        q = q.filter(Organization.verification_status == status_filter.upper())
    return [serialize_org(o, private=True) for o in q.order_by(desc(Organization.created_at)).all()]


@router.get("/me")
def get_my_organization(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    membership = get_any_membership(db, current_user.id) if current_user.role in ORG_ROLES else None
    if not membership:
        return {"organization": None, "membership": None}
    org = db.query(Organization).filter(Organization.id == membership.organization_id).first()
    return {
        "organization": serialize_org(org, private=membership.membership_status == "ACTIVE") if org else None,
        "membership": _serialize_member(db, membership),
    }


@router.post("/verify")
def verify_organization(
    payload: VerifyOrgRequest,
    current_user: User = Depends(require_roles("MODERATOR")),
    db: Session = Depends(get_db),
):
    """Only a Trust & Safety moderator can change an organization's verification status.

    An organization can never verify itself: a VERIFIED status is what makes its signatures trusted.
    """
    org = db.query(Organization).filter(Organization.id == payload.organization_id).first()
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    target_status = payload.status.upper()
    if target_status not in ORG_VERIFICATION_STATUSES:
        raise HTTPException(status_code=400, detail="Status must be VERIFIED, REJECTED or SUSPENDED")

    previous = org.verification_status
    org.verification_status = target_status
    if target_status == "VERIFIED":
        org.verified_at = datetime.now(timezone.utc)

    for admin in (
        db.query(OrganizationMember)
        .filter(OrganizationMember.organization_id == org.id, OrganizationMember.member_role == "ADMIN")
        .all()
    ):
        db.add(
            Notification(
                user_id=admin.user_id,
                notification_type="ORGANIZATION_REVIEW",
                title=f"Organization {target_status}",
                message=f"{org.name} was marked {target_status} by Trust & Safety: {payload.verification_evidence}",
            )
        )

    record_audit_event(
        db,
        action="ORGANIZATION_VERIFICATION_DECISION",
        resource_type="organization",
        resource_id=org.id,
        actor_id=current_user.id,
        organization_id=org.id,
        event_metadata={
            "previous_status": previous,
            "status": target_status,
            "evidence": payload.verification_evidence,
        },
    )
    db.commit()
    db.refresh(org)
    return serialize_org(org, private=True)


@router.get("/members")
def list_organization_members(
    current_user: User = Depends(require_roles("COMPANY_ADMIN", "HR")),
    db: Session = Depends(get_db),
):
    membership = require_active_membership(db, current_user)
    members = (
        db.query(OrganizationMember)
        .filter(OrganizationMember.organization_id == membership.organization_id)
        .order_by(OrganizationMember.created_at)
        .all()
    )
    return [_serialize_member(db, m) for m in members]


@router.post("/members/invite", status_code=status.HTTP_201_CREATED)
def invite_member(
    payload: InviteMemberRequest,
    current_user: User = Depends(require_roles("COMPANY_ADMIN")),
    db: Session = Depends(get_db),
):
    admin_membership = require_org_admin(db, current_user)

    role = payload.member_role.upper()
    if role not in MEMBER_ROLES:
        raise HTTPException(status_code=400, detail="Invalid member role")

    target_user = db.query(User).filter(User.email == payload.email.lower().strip()).first()
    if not target_user:
        raise HTTPException(status_code=404, detail="User with this email is not registered on Averity yet")
    if target_user.role not in ORG_ROLES:
        raise HTTPException(
            status_code=400,
            detail="Only HR or Company Admin accounts can be added to an organization",
        )
    if role == "ADMIN" and target_user.role != "COMPANY_ADMIN":
        raise HTTPException(status_code=400, detail="Only Company Admin accounts can hold the ADMIN member role")
    if get_any_membership(db, target_user.id):
        raise HTTPException(status_code=409, detail="User already belongs to an organization")

    can_sign = role in {"ADMIN", "SIGNER"} if payload.can_sign_offers is None else payload.can_sign_offers
    if role == "HR_VIEWER":
        can_sign = False

    member = OrganizationMember(
        organization_id=admin_membership.organization_id,
        user_id=target_user.id,
        member_role=role,
        membership_status="ACTIVE",
        can_sign_offers=can_sign,
        invited_by=current_user.id,
    )
    db.add(member)
    db.flush()

    db.add(
        Notification(
            user_id=target_user.id,
            notification_type="ORGANIZATION_MEMBERSHIP",
            title="Added to an organization",
            message=f"{current_user.full_name} added you to their organization as {role}.",
        )
    )
    record_audit_event(
        db,
        action="ORGANIZATION_MEMBER_ADDED",
        resource_type="organization_member",
        resource_id=member.id,
        actor_id=current_user.id,
        organization_id=admin_membership.organization_id,
        event_metadata={"member_email": target_user.email, "member_role": role, "can_sign_offers": can_sign},
    )
    db.commit()
    db.refresh(member)
    return _serialize_member(db, member)


@router.patch("/members/{member_id}")
def update_member(
    member_id: str,
    payload: UpdateMemberRequest,
    current_user: User = Depends(require_roles("COMPANY_ADMIN")),
    db: Session = Depends(get_db),
):
    admin_membership = require_org_admin(db, current_user)

    member = (
        db.query(OrganizationMember)
        .filter(
            OrganizationMember.id == member_id,
            OrganizationMember.organization_id == admin_membership.organization_id,
        )
        .first()
    )
    if not member:
        raise HTTPException(status_code=404, detail="Member not found")
    if member.id == admin_membership.id:
        raise HTTPException(
            status_code=400,
            detail="You cannot change your own membership; ask another organization admin",
        )

    if payload.membership_status is not None:
        new_status = payload.membership_status.upper()
        if new_status not in {"ACTIVE", "SUSPENDED"}:
            raise HTTPException(status_code=400, detail="Invalid membership status")
        member.membership_status = new_status
    if payload.member_role is not None:
        new_role = payload.member_role.upper()
        if new_role not in MEMBER_ROLES:
            raise HTTPException(status_code=400, detail="Invalid member role")
        target_user = db.query(User).filter(User.id == member.user_id).first()
        if new_role == "ADMIN" and (not target_user or target_user.role != "COMPANY_ADMIN"):
            raise HTTPException(status_code=400, detail="Only Company Admin accounts can hold the ADMIN member role")
        member.member_role = new_role
    if payload.can_sign_offers is not None:
        member.can_sign_offers = payload.can_sign_offers
    if member.member_role == "HR_VIEWER":
        member.can_sign_offers = False

    record_audit_event(
        db,
        action="ORGANIZATION_MEMBER_UPDATED",
        resource_type="organization_member",
        resource_id=member.id,
        actor_id=current_user.id,
        organization_id=admin_membership.organization_id,
        event_metadata=payload.model_dump(exclude_none=True),
    )
    db.commit()
    db.refresh(member)
    return _serialize_member(db, member)


@router.get("/signing-keys")
def list_signing_keys(
    current_user: User = Depends(require_roles("COMPANY_ADMIN", "HR")),
    db: Session = Depends(get_db),
):
    """Signing keys of the caller's own organization (public halves only)."""
    membership = require_active_membership(db, current_user)
    keys = (
        db.query(SigningKey)
        .filter(SigningKey.organization_id == membership.organization_id)
        .order_by(desc(SigningKey.created_at))
        .all()
    )
    return [serialize_signing_key(k) for k in keys]


@router.post("/signing-keys/rotate", status_code=status.HTTP_201_CREATED)
def rotate_organization_signing_key(
    current_user: User = Depends(require_roles("COMPANY_ADMIN")),
    db: Session = Depends(get_db),
):
    membership = require_org_admin(db, current_user)
    previous = get_active_signing_key(db, membership.organization_id, create=False)
    new_key = rotate_signing_key(db, membership.organization_id)
    record_audit_event(
        db,
        action="SIGNING_KEY_ROTATED",
        resource_type="signing_key",
        resource_id=new_key.key_id,
        actor_id=current_user.id,
        organization_id=membership.organization_id,
        event_metadata={"previous_key_id": previous.key_id if previous else None, "new_key_id": new_key.key_id},
    )
    db.commit()
    db.refresh(new_key)
    return serialize_signing_key(new_key)


@router.post("/signing-keys/{key_id}/revoke")
def revoke_organization_signing_key(
    key_id: str,
    payload: RevokeKeyRequest,
    current_user: User = Depends(require_roles("COMPANY_ADMIN")),
    db: Session = Depends(get_db),
):
    membership = require_org_admin(db, current_user)
    key = (
        db.query(SigningKey)
        .filter(SigningKey.key_id == key_id, SigningKey.organization_id == membership.organization_id)
        .first()
    )
    if not key:
        raise HTTPException(status_code=404, detail="Signing key not found")
    if key.status == KEY_STATUS_REVOKED:
        raise HTTPException(status_code=409, detail="Signing key is already revoked")

    revoke_signing_key(db, key, payload.reason.strip())
    record_audit_event(
        db,
        action="SIGNING_KEY_REVOKED",
        resource_type="signing_key",
        resource_id=key.key_id,
        actor_id=current_user.id,
        organization_id=membership.organization_id,
        event_metadata={"reason": payload.reason.strip()},
    )
    db.commit()
    db.refresh(key)
    return serialize_signing_key(key)


@router.get("/{org_id}")
def get_organization(
    org_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    org = db.query(Organization).filter(Organization.id == org_id).first()
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")
    membership = get_active_membership(db, current_user)
    is_member = membership is not None and membership.organization_id == org.id
    return serialize_org(org, private=is_member or current_user.role == "MODERATOR")
