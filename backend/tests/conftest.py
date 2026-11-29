"""Shared test setup: isolated SQLite database, storage directory and secrets."""
import base64
import io
import os
import shutil
import sys
import uuid
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

TEST_DB = BACKEND_DIR / "test_averity.db"
TEST_STORAGE = BACKEND_DIR / "test_storage"

os.environ["APP_ENV"] = "test"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB.as_posix()}"
os.environ["LOCAL_STORAGE_DIR"] = str(TEST_STORAGE)
os.environ["JWT_SECRET_KEY"] = "test-only-jwt-secret-" + "x" * 32
os.environ["SIGNING_KEY_ENCRYPTION_KEY"] = base64.b64encode(os.urandom(32)).decode()
os.environ["MAX_UPLOAD_SIZE_MB"] = "1"
os.environ["FRONTEND_URL"] = "http://localhost:5173"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from reportlab.pdfgen import canvas  # noqa: E402

from app.auth.security import hash_password  # noqa: E402
from app.core.rate_limit import limiter  # noqa: E402
from app.database.migrate import init_database  # noqa: E402
from app.database.models import User  # noqa: E402
from app.database.session import SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402

PASSWORD = "StrongPass#123"


@pytest.fixture(scope="session", autouse=True)
def _database():
    engine.dispose()
    if TEST_DB.exists():
        TEST_DB.unlink()
    shutil.rmtree(TEST_STORAGE, ignore_errors=True)
    init_database()
    yield
    engine.dispose()
    if TEST_DB.exists():
        TEST_DB.unlink()
    shutil.rmtree(TEST_STORAGE, ignore_errors=True)


@pytest.fixture(autouse=True)
def _reset_rate_limits():
    limiter.clear()
    yield
    limiter.clear()


@pytest.fixture(scope="session")
def client(_database):
    return TestClient(app)


class Actor:
    def __init__(self, data: dict, password: str = PASSWORD):
        self.token = data["access_token"]
        self.id = data["user"]["id"]
        self.email = data["user"]["email"]
        self.role = data["user"]["role"]
        self.password = password

    @property
    def headers(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"}


def unique_email(prefix: str, domain: str = "example.in") -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}@{domain}"


def register(client, role: str, *, email: str | None = None, name: str = "Test User") -> Actor:
    limiter.clear()
    res = client.post(
        "/api/v1/auth/register",
        json={"email": email or unique_email(role.lower()), "password": PASSWORD, "full_name": name, "role": role},
    )
    assert res.status_code == 201, res.text
    return Actor(res.json())


def make_moderator(client) -> Actor:
    """Moderators cannot self-register; they are provisioned directly, as an operator would."""
    email = unique_email("moderator", "averity.trust")
    db = SessionLocal()
    db.add(User(email=email, full_name="Test Moderator", role="MODERATOR", password_hash=hash_password(PASSWORD)))
    db.commit()
    db.close()
    res = client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
    assert res.status_code == 200, res.text
    return Actor(res.json())


def make_org(client, admin: Actor, moderator: Actor | None, *, verify: bool = True) -> str:
    domain = f"org-{uuid.uuid4().hex[:8]}.in"
    res = client.post(
        "/api/v1/organizations",
        json={"name": f"Org {domain}", "domain": domain, "official_email": f"hr@{domain}"},
        headers=admin.headers,
    )
    assert res.status_code == 201, res.text
    org_id = res.json()["id"]
    if verify:
        res = client.post(
            "/api/v1/organizations/verify",
            json={"organization_id": org_id, "status": "VERIFIED", "verification_evidence": "Registry extract checked"},
            headers=moderator.headers,
        )
        assert res.status_code == 200, res.text
    return org_id


def issue_offer(client, signer: Actor, candidate_email: str, **overrides) -> dict:
    body = {
        "candidate_name": "Aarav Kumar",
        "candidate_email": candidate_email,
        "role_title": "Software Engineer",
        "department": "Platform",
        "fixed_ctc": 1800000,
        "variable_ctc": 200000,
        "bonus": 100000,
        "currency": "INR",
    }
    body.update(overrides)
    res = client.post("/api/v1/offers/issue", json=body, headers=signer.headers)
    assert res.status_code == 201, res.text
    return res.json()


def download_pdf(client, offer_id: str, actor: Actor) -> bytes:
    res = client.get(f"/api/v1/offers/{offer_id}/pdf", headers=actor.headers)
    assert res.status_code == 200, res.text
    return res.content


def verify_pdf(client, actor: Actor, pdf: bytes, *, reference: str | None = None, name: str = "offer.pdf"):
    return client.post(
        "/api/v1/verification/check",
        files={"file": (name, pdf, "application/pdf")},
        data={"offer_reference": reference} if reference else {},
        headers=actor.headers,
    )


def make_plain_pdf(text: str = "Offer of employment. Fixed CTC: INR 2,400,000 per annum.") -> bytes:
    """A real, well-formed PDF from a company that is not registered with Averity."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.setCreator("Acme HRIS")
    c.drawString(72, 720, text)
    c.showPage()
    c.save()
    return buf.getvalue()


class World:
    """One verified organization with an admin, plus a candidate, an outside recruiter and a moderator."""

    def __init__(self, client):
        self.moderator = make_moderator(client)
        self.admin = register(client, "COMPANY_ADMIN", name="Priya Singh")
        self.org_id = make_org(client, self.admin, self.moderator)
        self.candidate = register(client, "CANDIDATE", name="Aarav Kumar")
        self.recruiter = register(client, "HR", name="Neha Verma")
        self.outsider = register(client, "HR", name="Intruder")
        self.other_candidate = register(client, "CANDIDATE", name="Other Candidate")


@pytest.fixture(scope="session")
def world(client) -> World:
    return World(client)
