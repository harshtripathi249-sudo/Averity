# AVerity — Cryptographic Offer Verification & Privacy-Preserving Recruitment Trust Platform

> **Trust Every Offer. Share Only What Matters.**

**Live Application**: https://averity.vercel.app  
**Backend API & Docs**: https://averity.onrender.com/docs

---

## Problem Statement

The recruitment ecosystem faces a bidirectional trust and privacy gap:

1. **Fake & Manipulated Offer Letters**: Offer letters circulate as ordinary PDFs that are easy to forge or edit (inflated CTC, fake company letterheads, fraudulent consultancies demanding advance fees). Candidates and recruiters lack a reliable way to verify authenticity.
2. **Duplicate & Overlapping Offer Uncertainty**: HR teams struggle to confirm whether a candidate holds another genuine offer without relying on informal phone calls or unverified screenshots.
3. **Exposure of Confidential Salary Information**: Proving a competing offer typically forces candidates to forward their entire offer letter—exposing their current employer, variable pay, bonuses, ESOPs, and personal details the recipient never needed.
4. **Lack of Accountable Fraud Reporting**: Victims of fake recruiters or forged offers have no structured, evidence-backed reporting and human-reviewed moderation workflow that prevents false accusations while flagging confirmed bad actors.

---

## Our Solution (AVerity)

AVerity establishes verifiable recruitment trust through **cryptographic signatures**, **PDF forensic inspection**, **consent-controlled compensation sharing**, and **human-reviewed moderation**:

| Module | What AVerity Delivers |
| --- | --- |
| **Cryptographic Offer Issuance** | Verified organizations generate offer PDFs with an embedded verification QR code, `SHA-256` hash of the finalized PDF bytes, canonical JSON payload, and `Ed25519` digital signature. |
| **Verification & Forensic Engine** | Upload any offer PDF to check `SHA-256` integrity, `Ed25519` signature validity, lifecycle status (`VERIFIED`, `TAMPERED`, `REVOKED`, `EXPIRED`, `UNVERIFIED`, `SUSPICIOUS`), **duplicate document detection**, and PyMuPDF/`pdfplumber` metadata & structural indicators. Public QR check (`/verify/:offerReference`) reveals registry status without exposing compensation PII. |
| **Candidate Offer Vault & Lifecycle** | Candidates store verified and uploaded offers, track and update lifecycle statuses (`ACTIVE`, `ACCEPTED`, `DECLINED`, `WITHDRAWN`, `JOINED`), and compare multiple offers side-by-side. |
| **Consent-Based Compensation Sharing** | HR sends consent requests; candidates choose **exact fields** to disclose (e.g., Fixed CTC + Offer Status while hiding Employer Name & Variable Pay), bind the link to the recipient's email, set expiry & view limits (enforced atomically), and revoke access instantly. Unapproved fields are stripped server-side (`Cache-Control: no-store`). |
| **HR Other-Offer Check (Consent-Gated)** | HR can check whether a candidate holds another active offer (`GET /api/v1/consent/candidate-offer-check`), returning data **only** when the candidate has granted active consent. |
| **Transparency & Benchmarks** | Anonymized, aggregated verified offer statistics by company and role (`GET /api/v1/dashboard/transparency`) plus candidate side-by-side compensation comparison—with zero public exposure of confidential candidate data. |
| **Fraud Reporting & Moderation** | Authenticated users submit evidence-backed fraud reports (`.pdf`, `.png`, `.jpg`, `.eml`, `.txt`) and appeals. Human Trust & Safety moderators review evidence, request additional information, and confirm entries into the Restricted Registry (no automated blacklisting). |
| **Tamper-Evident Audit Chain** | Every critical action (auth, org verification, issuance, verification, consent grant/access/revocation, moderation decisions) is recorded in a `SHA-256` hash-chained `audit_logs` table. |

---

## Screenshots

### 1. Opening Scroll-Driven Brand Reveal
![AVerity Opening Reveal](docs/screenshots/opening-reveal.jpg)

### 2. Landing Page & Verified Credential Preview
![AVerity Landing Hero](docs/screenshots/landing-hero.jpg)

### 3. Authentication (Email/Password + Google/Firebase Sign-In)
![AVerity Sign In](docs/screenshots/login-screen.jpg)

---

## Technology Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, TanStack Query, React Router, Lucide Icons, Firebase Auth (optional Google Sign-In)
- **Backend**: Python, FastAPI, Pydantic v2, SQLAlchemy 2.0, `cryptography` (`Ed25519`), PyMuPDF, `pdfplumber`, `qrcode`, ReportLab
- **Database & Storage**: PostgreSQL (Supabase / Render) with Row Level Security (`supabase/migrations/001_initial_schema.sql`), plus local SQLite fallback for zero-dependency development
- **Deployment**: Vercel (Frontend) + Render (Backend & PostgreSQL)

---

## Local Setup & Running

### 1. Backend
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```
API docs: `http://127.0.0.1:8000/docs`

### 2. Frontend
```powershell
cd frontend
npm install
npm run dev
```
Web app: `http://127.0.0.1:5173`

### 3. Automated Tests
```powershell
cd backend
.\.venv\Scripts\pytest.exe -v
```

---

## Environment Configuration
Copy `.env.example` to `.env` and configure `DATABASE_URL`, `JWT_SECRET_KEY`, `SIGNING_KEY_ENCRYPTION_KEY`, `FRONTEND_URL`, and optional `FIREBASE_PROJECT_ID` / `VITE_FIREBASE_*` keys before production deployment. Never commit `.env` or private signing keys.
