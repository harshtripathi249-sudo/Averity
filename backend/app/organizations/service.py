"""Organization membership lookups shared by every router that enforces organization isolation."""
from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.database.models import Organization, OrganizationMember, User

ORG_ROLES = {"HR", "COMPANY_ADMIN"}


def get_any_membership(db: Session, user_id: str) -> Optional[OrganizationMember]:
    """Membership regardless of status. Used only to stop a user joining a second organization."""
    return db.query(OrganizationMember).filter(OrganizationMember.user_id == user_id).first()


def get_active_membership(db: Session, user: User) -> Optional[OrganizationMember]:
    """The user's ACTIVE membership, or None. Suspended and invited members get no access."""
    if user.role not in ORG_ROLES:
        return None
    return (
        db.query(OrganizationMember)
        .filter(
            OrganizationMember.user_id == user.id,
            OrganizationMember.membership_status == "ACTIVE",
        )
        .first()
    )


def require_active_membership(db: Session, user: User) -> OrganizationMember:
    membership = get_active_membership(db, user)
    if not membership:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not an active member of any organization",
        )
    return membership


def require_org_admin(db: Session, user: User) -> OrganizationMember:
    membership = require_active_membership(db, user)
    if user.role != "COMPANY_ADMIN" or membership.member_role != "ADMIN":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Organization admin access required")
    return membership


def require_membership_of(db: Session, user: User, organization_id: Optional[str]) -> OrganizationMember:
    """Active membership in exactly this organization, otherwise 403."""
    membership = get_active_membership(db, user)
    if not membership or not organization_id or membership.organization_id != organization_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cross-organization access denied")
    return membership


def get_organization(db: Session, organization_id: Optional[str]) -> Optional[Organization]:
    if not organization_id:
        return None
    return db.query(Organization).filter(Organization.id == organization_id).first()
