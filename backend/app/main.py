import logging
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.auth.router import router as auth_router
from app.consent.router import router as consent_router
from app.core.config import get_settings
from app.assistant.router import router as assistant_router
from app.auth.firebase import router as firebase_router
from app.dashboard.router import router as dashboard_router
from app.database.migrate import init_database
from app.database.session import SessionLocal
from app.fraud_reports.router import router as fraud_router
from app.moderation.router import router as moderation_router
from app.offers.router import router as offers_router
from app.organizations.router import router as org_router
from app.verification.router import router as verification_router

settings = get_settings()
logger = logging.getLogger("averity")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Fail fast if required secrets are missing in production.
    settings.get_jwt_secret()
    settings.get_signing_kek()
    init_database()
    seed = settings.SEED_DEMO_DATA if settings.SEED_DEMO_DATA is not None else settings.APP_ENV == "development"
    if seed and settings.APP_ENV != "test":
        # Demo accounts: on by default in development; opt-in elsewhere with SEED_DEMO_DATA=true.
        from app.database.seed import ensure_demo_seed

        db = SessionLocal()
        try:
            ensure_demo_seed(db)
        finally:
            db.close()
    yield


app = FastAPI(
    title="Averity API",
    description="Cryptographic Offer-Verification & Privacy-Preserving Recruitment Trust Platform",
    version="2.1.0",
    lifespan=lifespan,
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None,
    openapi_url=None if settings.is_production else "/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,  # authentication is a bearer header, not a cookie
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=["X-Request-ID", "Content-Disposition"],
)


@app.middleware("http")
async def add_request_id_and_security_headers(request: Request, call_next):
    request_id = str(uuid.uuid4())
    try:
        response = await call_next(request)
    except Exception as exc:
        # Log the exception type only: messages can contain request data.
        logger.exception("Unhandled backend error request_id=%s: %s", request_id, type(exc).__name__)
        response = JSONResponse(
            status_code=500,
            content={"detail": "An internal server error occurred", "request_id": request_id},
        )
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    if request.url.path.startswith("/api/"):
        # API responses carry personal and compensation data; nothing may be cached.
        response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.get("/health")
def health_check():
    return {"status": "ok", "app": settings.APP_NAME}


app.include_router(auth_router)
app.include_router(org_router)
app.include_router(offers_router)
app.include_router(verification_router)
app.include_router(consent_router)
app.include_router(fraud_router)
app.include_router(moderation_router)
app.include_router(dashboard_router)
app.include_router(firebase_router)
app.include_router(assistant_router)
