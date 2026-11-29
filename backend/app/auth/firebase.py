"""Firebase Authentication sign-in.

The browser signs in with Firebase (e.g. Google) and sends the Firebase ID token here. The backend
verifies that token against Google's public signing certificates and then issues its own AVerity
session token, so roles, organization membership and session revocation keep working unchanged.
No Firebase service-account key is needed: verification uses only public certificates.
"""
import time
from datetime import datetime, timezone
from typing import Optional

import httpx
import jwt
from cryptography import x509
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.audit.service import record_audit_event
from app.auth.router import ALLOWED_SIGNUP_ROLES, AuthResponse, _build_user_response
from app.auth.security import create_access_token
from app.core.config import get_settings
from app.core.rate_limit import client_ip, enforce_rate_limit
from app.database.models import User
from app.database.session import get_db

settings = get_settings()
router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])

GOOGLE_CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
_cert_cache: dict = {"expires": 0.0, "keys": {}}


class FirebaseLoginRequest(BaseModel):
    id_token: str = Field(min_length=100, max_length=8192)
    # Used only when the account does not exist yet. MODERATOR can never be chosen.
    role: str = Field(default="CANDIDATE", max_length=32)


def _google_public_keys() -> dict:
    now = time.time()
    if _cert_cache["keys"] and _cert_cache["expires"] > now:
        return _cert_cache["keys"]
    try:
        res = httpx.get(GOOGLE_CERTS_URL, timeout=10)
        res.raise_for_status()
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail="Could not reach Google to verify the sign-in") from exc
    keys = {
        kid: x509.load_pem_x509_certificate(pem.encode()).public_key() for kid, pem in res.json().items()
    }
    max_age = 3600
    for part in res.headers.get("cache-control", "").split(","):
        if part.strip().startswith("max-age="):
            max_age = int(part.strip().split("=", 1)[1])
    _cert_cache.update({"keys": keys, "expires": now + max_age})
    return keys


def verify_firebase_id_token(id_token: str) -> dict:
    """Validate signature (RS256), audience, issuer, expiry and subject of a Firebase ID token."""
    project_id = settings.FIREBASE_PROJECT_ID
    if not project_id:
        raise HTTPException(status_code=503, detail="Firebase sign-in is not configured on this server")
    invalid = HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired Firebase sign-in")
    try:
        kid = jwt.get_unverified_header(id_token).get("kid")
        key = _google_public_keys().get(kid)
        if key is None:
            raise invalid
        claims = jwt.decode(
            id_token,
            key,
            algorithms=["RS256"],  # never accept HS256/none for a third-party token
            audience=project_id,
            issuer=f"https://securetoken.google.com/{project_id}",
            options={"require": ["exp", "iat", "sub", "aud", "iss"]},
            leeway=30,
        )
    except jwt.PyJWTError as exc:
        raise invalid from exc
    if not claims.get("sub"):
        raise invalid
    return claims


@router.get("/firebase/status")
def firebase_status():
    return {"enabled": bool(settings.FIREBASE_PROJECT_ID)}


@router.post("/firebase", response_model=AuthResponse)
def firebase_login(payload: FirebaseLoginRequest, request: Request, db: Session = Depends(get_db)):
    enforce_rate_limit("firebase-login", client_ip(request), limit=30, window_seconds=300)
    claims = verify_firebase_id_token(payload.id_token)

    email = (claims.get("email") or "").lower().strip()
    # Accounts are matched by email, so the provider must vouch for it.
    if not email or not claims.get("email_verified"):
        raise HTTPException(status_code=403, detail="Your Firebase account has no verified email address")
    uid: str = claims["sub"]

    user: Optional[User] = db.query(User).filter(User.email == email).first()
    created = False
    if user is None:
        role = payload.role.upper()
        if role not in ALLOWED_SIGNUP_ROLES:
            raise HTTPException(status_code=400, detail="Role must be CANDIDATE, HR, or COMPANY_ADMIN")
        user = User(
            email=email,
            full_name=(claims.get("name") or email.split("@")[0])[:120],
            role=role,
            password_hash=None,  # this account signs in with Firebase only
            email_verified_at=datetime.now(timezone.utc),  # verified by the identity provider
            account_status="ACTIVE",
        )
        db.add(user)
        db.flush()
        created = True
    if user.account_status != "ACTIVE":
        raise HTTPException(status_code=403, detail="Account is suspended or deactivated")

    record_audit_event(
        db,
        action="USER_REGISTERED" if created else "USER_LOGIN",
        resource_type="user",
        resource_id=user.id,
        actor_id=user.id,
        event_metadata={
            "method": "firebase",
            "provider": (claims.get("firebase") or {}).get("sign_in_provider"),
            "firebase_uid": uid,
            **({"role": user.role} if created else {}),
        },
    )
    db.commit()
    db.refresh(user)
    return AuthResponse(access_token=create_access_token(user), user=_build_user_response(db, user))
