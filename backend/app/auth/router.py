from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy.orm import Session

from app.audit.service import record_audit_event
from app.auth.security import (
    create_access_token,
    get_current_token_payload,
    get_current_user,
    hash_password,
    password_needs_rehash,
    revoke_token,
    verify_password_constant_time,
)
from app.core.config import get_settings
from app.core.rate_limit import client_ip, enforce_rate_limit, limiter
from app.database.models import Organization, User
from app.database.session import get_db
from app.organizations.service import get_active_membership

settings = get_settings()

router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])

ALLOWED_SIGNUP_ROLES = {"CANDIDATE", "HR", "COMPANY_ADMIN"}


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=120)
    role: str = Field(default="CANDIDATE")

    @field_validator("password")
    @classmethod
    def _password_strength(cls, value: str) -> str:
        if not any(c.isalpha() for c in value) or not any(c.isdigit() for c in value):
            raise ValueError("Password must contain at least one letter and one digit")
        return value


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserResponse(BaseModel):
    id: str
    email: str
    full_name: str
    role: str
    account_status: str
    email_verified_at: Optional[datetime] = None
    organization_id: Optional[str] = None
    organization_name: Optional[str] = None
    organization_status: Optional[str] = None
    member_role: Optional[str] = None
    can_sign_offers: bool = False


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse


def _build_user_response(db: Session, user: User) -> UserResponse:
    membership = get_active_membership(db, user)
    member_role = None
    org_id = None
    org_name = None
    org_status = None
    can_sign = False
    if membership:
        org = db.query(Organization).filter(Organization.id == membership.organization_id).first()
        if org:
            org_id = org.id
            org_name = org.name
            org_status = org.verification_status
            member_role = membership.member_role
            can_sign = membership.can_sign_offers and org.verification_status == "VERIFIED"

    return UserResponse(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=user.role,
        account_status=user.account_status,
        email_verified_at=user.email_verified_at,
        organization_id=org_id,
        organization_name=org_name,
        organization_status=org_status,
        member_role=member_role,
        can_sign_offers=can_sign,
    )


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    enforce_rate_limit("register", client_ip(request), limit=10, window_seconds=3600)
    # MODERATOR accounts can never be self-registered.
    role = payload.role.upper()
    if role not in ALLOWED_SIGNUP_ROLES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Role must be CANDIDATE, HR, or COMPANY_ADMIN",
        )

    email = payload.email.lower().strip()
    existing = db.query(User).filter(User.email == email).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists",
        )

    user = User(
        email=email,
        full_name=payload.full_name.strip(),
        role=role,
        password_hash=hash_password(payload.password),
        # No email provider is configured, so ownership of the address is NOT proven here.
        # Production must send a verification link before setting this (see IMPLEMENTATION_AUDIT.md).
        email_verified_at=datetime.now(timezone.utc),
        account_status="ACTIVE",
    )
    db.add(user)
    db.flush()

    record_audit_event(
        db,
        action="USER_REGISTERED",
        resource_type="user",
        resource_id=user.id,
        actor_id=user.id,
        event_metadata={"role": user.role},
    )
    db.commit()
    db.refresh(user)

    token = create_access_token(user)
    return AuthResponse(access_token=token, user=_build_user_response(db, user))


@router.post("/login", response_model=AuthResponse)
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    window = settings.LOGIN_LOCKOUT_MINUTES * 60
    throttle_key = f"login-failed:{email}"
    if settings.RATE_LIMIT_ENABLED and limiter.count(throttle_key, window) >= settings.LOGIN_MAX_FAILED_ATTEMPTS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many failed sign-in attempts. Try again in {settings.LOGIN_LOCKOUT_MINUTES} minutes.",
        )
    enforce_rate_limit("login-ip", client_ip(request), limit=30, window_seconds=300)

    user = db.query(User).filter(User.email == email).first()
    if not verify_password_constant_time(payload.password, user.password_hash if user else None):
        limiter.add(throttle_key, window)
        if user:
            record_audit_event(
                db,
                action="USER_LOGIN_FAILED",
                resource_type="user",
                resource_id=user.id,
                actor_id=user.id,
                event_metadata={"reason": "invalid_credentials"},
            )
            db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if user.account_status != "ACTIVE":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is suspended or deactivated",
        )

    limiter.reset(throttle_key)
    if password_needs_rehash(user.password_hash):
        user.password_hash = hash_password(payload.password)

    record_audit_event(
        db,
        action="USER_LOGIN",
        resource_type="user",
        resource_id=user.id,
        actor_id=user.id,
    )
    db.commit()

    token = create_access_token(user)
    return AuthResponse(access_token=token, user=_build_user_response(db, user))


@router.post("/logout")
def logout(
    current_user: User = Depends(get_current_user),
    token_payload: dict = Depends(get_current_token_payload),
    db: Session = Depends(get_db),
):
    # The token is added to the denylist, so it is rejected from now on even though it has not expired.
    revoke_token(db, token_payload, current_user.id)
    record_audit_event(
        db,
        action="USER_LOGOUT",
        resource_type="user",
        resource_id=current_user.id,
        actor_id=current_user.id,
    )
    db.commit()
    return {"message": "Logged out successfully"}


@router.get("/me", response_model=UserResponse)
def get_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _build_user_response(db, current_user)
