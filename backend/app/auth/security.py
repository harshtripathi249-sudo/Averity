import base64
import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.models import RevokedToken, User
from app.database.session import get_db

settings = get_settings()
bearer_scheme = HTTPBearer(auto_error=False)

PBKDF2_ITERATIONS = 600_000  # OWASP guidance for PBKDF2-HMAC-SHA256


def hash_password(password: str, iterations: int = PBKDF2_ITERATIONS) -> str:
    """Hash a password using PBKDF2-HMAC-SHA256 with a random 16-byte salt."""
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"pbkdf2_sha256${iterations}${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, iter_s, salt_b64, dk_b64 = stored_hash.split("$")
        if scheme != "pbkdf2_sha256":
            return False
        salt = base64.b64decode(salt_b64)
        expected_dk = base64.b64decode(dk_b64)
        actual_dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, int(iter_s))
        return hmac.compare_digest(actual_dk, expected_dk)
    except Exception:
        return False


def password_needs_rehash(stored_hash: str) -> bool:
    try:
        return int(stored_hash.split("$")[1]) < PBKDF2_ITERATIONS
    except Exception:
        return True


# Verified against when the email is unknown so response time does not reveal account existence.
_DUMMY_HASH = hash_password(secrets.token_urlsafe(16))


def verify_password_constant_time(password: str, stored_hash: Optional[str]) -> bool:
    if not stored_hash:
        verify_password(password, _DUMMY_HASH)
        return False
    return verify_password(password, stored_hash)


def create_access_token(user: User) -> str:
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    payload = {
        "sub": user.id,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "jti": secrets.token_hex(16),
    }
    return jwt.encode(payload, settings.get_jwt_secret(), algorithm=settings.JWT_ALGORITHM)


def decode_jwt_token(token: str) -> dict:
    # Supabase-issued tokens are accepted only when a Supabase JWT secret is configured.
    secrets_to_try = []
    if settings.SUPABASE_JWT_SECRET:
        secrets_to_try.append((settings.SUPABASE_JWT_SECRET, "authenticated"))
    secrets_to_try.append((settings.get_jwt_secret(), None))

    last_err: Optional[Exception] = None
    for secret, aud in secrets_to_try:
        try:
            kwargs: dict = {"algorithms": [settings.JWT_ALGORITHM], "options": {"require": ["exp", "sub"]}}
            if aud:
                kwargs["audience"] = aud
            return jwt.decode(token, secret, **kwargs)
        except jwt.PyJWTError as exc:
            last_err = exc
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired authentication token",
    ) from last_err


def revoke_token(db: Session, payload: dict, user_id: Optional[str]) -> None:
    jti = payload.get("jti")
    if not jti or db.get(RevokedToken, jti):
        return
    now = datetime.now(timezone.utc)
    # Opportunistic cleanup: denylist entries are useless once the token has expired anyway.
    db.query(RevokedToken).filter(RevokedToken.expires_at < now).delete(synchronize_session=False)
    db.add(
        RevokedToken(
            jti=jti,
            user_id=user_id,
            expires_at=datetime.fromtimestamp(int(payload["exp"]), tz=timezone.utc),
        )
    )


def _authenticate(credentials: Optional[HTTPAuthorizationCredentials], db: Session) -> tuple[User, dict]:
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    payload = decode_jwt_token(credentials.credentials)
    sub = payload.get("sub")
    if not sub:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject")
    jti = payload.get("jti")
    if jti and db.get(RevokedToken, jti):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session has been signed out")

    user = db.query(User).filter((User.id == sub) | (User.auth_user_id == sub)).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User account not found")
    if user.account_status != "ACTIVE":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is not active")
    return user, payload


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    # The role is always read from the database row, never from token claims.
    return _authenticate(credentials, db)[0]


def get_current_token_payload(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> dict:
    return _authenticate(credentials, db)[1]


def get_optional_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> Optional[User]:
    if not credentials or not credentials.credentials:
        return None
    try:
        return _authenticate(credentials, db)[0]
    except HTTPException:
        return None


def require_roles(*allowed_roles: str):
    def _checker(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied. Required role: {', '.join(allowed_roles)}",
            )
        return current_user

    return _checker
