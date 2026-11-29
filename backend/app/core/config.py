import base64
import secrets
from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_ENV: str = "development"
    APP_NAME: str = "Averity"

    FRONTEND_URL: str = "http://localhost:5173"
    BACKEND_URL: str = "http://localhost:8000"

    DATABASE_URL: str = "sqlite:///./averity_dev.db"

    SUPABASE_URL: str = ""
    SUPABASE_ANON_KEY: str = ""
    SUPABASE_SERVICE_ROLE_KEY: str = ""
    SUPABASE_JWT_SECRET: str = ""

    JWT_SECRET_KEY: str = ""
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 8

    # Base64 of 32 random bytes. Wraps organization Ed25519 private keys at rest (AES-256-GCM).
    SIGNING_KEY_ENCRYPTION_KEY: str = ""

    # Firebase Authentication: project ID only (ID tokens are verified with Google's public certs).
    FIREBASE_PROJECT_ID: str = ""

    # Create the four demo accounts on first start. On by default in development only. Set to true
    # on a hosted demo; the demo password is public, so never enable it with real user data.
    SEED_DEMO_DATA: bool | None = None

    # In-app AI assistant (Claude). The key never leaves the backend.
    ANTHROPIC_API_KEY: str = ""
    ASSISTANT_MODEL: str = "claude-opus-5-5"

    STORAGE_BUCKET: str = "averity-documents"
    LOCAL_STORAGE_DIR: str = "./storage"

    EMAIL_PROVIDER_API_KEY: str = ""

    MAX_UPLOAD_SIZE_MB: int = 10
    MAX_PDF_PAGES: int = 60
    SHARE_TOKEN_DEFAULT_HOURS: int = 24
    SHARE_TOKEN_DEFAULT_MAX_VIEWS: int = 3

    LOGIN_MAX_FAILED_ATTEMPTS: int = 5
    LOGIN_LOCKOUT_MINUTES: int = 15
    RATE_LIMIT_ENABLED: bool = True

    @property
    def is_production(self) -> bool:
        return self.APP_ENV == "production"

    def _dev_secret_file(self, name: str, generator) -> str:
        """Persist a generated development secret next to the backend (git-ignored)."""
        secret_file = Path(name)
        if secret_file.exists():
            return secret_file.read_text(encoding="utf-8").strip()
        generated = generator()
        secret_file.write_text(generated, encoding="utf-8")
        return generated

    def get_jwt_secret(self) -> str:
        if self.JWT_SECRET_KEY:
            return self.JWT_SECRET_KEY
        if self.is_production:
            raise RuntimeError("JWT_SECRET_KEY must be set in production")
        return self._dev_secret_file(".dev_jwt_secret", lambda: secrets.token_urlsafe(48))

    def get_signing_kek(self) -> bytes:
        """Return the 32-byte key-encryption key that wraps organization signing keys."""
        raw = self.SIGNING_KEY_ENCRYPTION_KEY
        if not raw:
            if self.is_production:
                raise RuntimeError("SIGNING_KEY_ENCRYPTION_KEY must be set in production")
            raw = self._dev_secret_file(
                ".dev_signing_kek", lambda: base64.b64encode(secrets.token_bytes(32)).decode()
            )
        key = base64.b64decode(raw)
        if len(key) != 32:
            raise RuntimeError("SIGNING_KEY_ENCRYPTION_KEY must be base64 of exactly 32 bytes")
        return key

    @property
    def max_upload_bytes(self) -> int:
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024

    @property
    def cors_origins(self) -> list[str]:
        origins = [self.FRONTEND_URL]
        if not self.is_production:
            origins += ["http://localhost:5173", "http://127.0.0.1:5173"]
        return list(dict.fromkeys([o.rstrip("/") for o in origins if o]))


@lru_cache()
def get_settings() -> Settings:
    return Settings()
