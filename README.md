# AVerity — Cryptographic Job Offer Verification and Privacy-Preserving Compensation Sharing

AVerity lets a verified company issue an offer letter that anyone holding the PDF can check, and lets the candidate prove selected compensation details to a recruiter without handing over the letter.

- **Issue:** the backend generates the PDF (with a QR code), hashes the final bytes with SHA-256 and signs a canonical payload with the organization's Ed25519 key.
- **Verify:** an uploaded PDF is hashed and compared with the signed record. Results are `VERIFIED`, `TAMPERED`, `SUSPICIOUS`, `UNVERIFIED`, `REVOKED` or `EXPIRED`, with every check listed. PDF forensics are reported separately as heuristics.
- **Share:** the candidate picks fields, a recipient, an expiry and a view limit. The backend filters fields, binds the link to the recipient, and the candidate can revoke it.
- **Report:** anyone can report recruitment fraud with evidence; a moderator reviews it. Nothing is listed automatically.
- **Audit:** every significant action is written to an append-only, hash-chained log.

## Stack

| Layer | Technology |
|---|---|
| Frontend (`frontend/`) | React 19, Vite, TypeScript, Tailwind CSS, TanStack Query, React Router |
| Backend (`backend/`) | FastAPI, SQLAlchemy 2, Pydantic 2, `cryptography` (Ed25519, AES-GCM), PyMuPDF, pdfplumber, ReportLab, `qrcode` |
| Database | SQLite for local development (created automatically). PostgreSQL / Supabase schema in `supabase/migrations/`. |

## Run it locally (Windows PowerShell)

### 1. Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

No configuration is needed for development: the database, storage directory and development secrets are created on first start. API docs: http://localhost:8000/docs.

If you already had the backend running before pulling these changes, stop it and start it again. The first start upgrades `averity_dev.db` in place (adds columns only).

### 2. Frontend

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. To point at a different API, create `frontend/.env` with `VITE_API_URL=http://host:port`.

### 3. Tests

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest tests -q
```

54 tests, about one minute. They use their own database and storage directory and never touch development data.

```powershell
cd frontend
npm run build      # type-checks and builds
```

## Demo accounts (development only)

Seeded on first start when `APP_ENV=development`. Password for all: `AverityDemo#2026`.

| Role | Email | Notes |
|---|---|---|
| Candidate | `rohan.deshmukh@example.in` | Has one signed offer in the vault |
| Company Admin | `admin@razorpay-demo.in` | Admin of a verified demo organization |
| HR Recruiter | `hr@stripe-demo.in` | Signer in a second verified demo organization |
| Moderator | `moderator@averity.trust` | Trust & Safety |

They are not created in `test` or `production`.

## End-to-end demo

### Scripted (2 minutes, no browser)

With the backend running:

```powershell
cd backend
.\.venv\Scripts\python.exe scripts\demo_e2e.py
```

It runs 17 steps against the live API and prints PASS/FAIL for each: issue → verify → tamper → unregistered PDF → QR → selective share → revoke → fraud report → moderation → organization approval → offer revocation → audit chain → logout.

### In the browser

1. **Issue.** Sign in as the Company Admin → *Issue Offer*. Fill the form with candidate email `rohan.deshmukh@example.in` and submit. Download the signed PDF.
2. **Verify.** Sign in as the Candidate → *Verify Offer* → upload the downloaded PDF → `VERIFIED`, every check passed.
3. **Tamper.** Open the PDF in any editor, change anything, save, upload again → `TAMPERED` (hash check fails, signature check still passes).
4. **Unregistered.** Upload any other PDF → `UNVERIFIED` (or `SUSPICIOUS` if it carries editing indicators). Never `VERIFIED`.
5. **Share.** Candidate → *My Offers* → *Share*. Tick only *Fixed CTC* and *Offer status*, recipient `hr@stripe-demo.in`, create the link and copy it.
6. **View.** In another browser profile (or after signing out), sign in as the HR Recruiter and open the link. Only the two fields appear, watermarked with the recipient's email. The employer is not shown.
7. **Revoke.** Candidate → *Shared Access* → *Revoke*. The recruiter's link stops working at once; the access log shows each attempt.
8. **Report.** Candidate → *Fraud Reports* → submit a report with a screenshot.
9. **Moderate.** Sign in as the Moderator → *Review Queue* → open the report, download the evidence, mark under review, approve or reject with a reason.
10. **Onboard a company.** Register a new *Company Admin*, register an organization on *Issue Offer*: it stays `PENDING`. Moderator → *Organizations* → verify it. The admin can now issue.
11. **Revoke an offer / rotate a key.** Company Admin → *Issued Offers* → *Revoke*; *Organization* → *Rotate key*. Re-verify the PDFs to see `REVOKED`, and that offers signed with the rotated key still verify.
12. **Audit.** Moderator → *Audit Logs* → *Verify hash chain*.

## Configuration

Copy `.env.example` to `.env`. Development needs nothing. Production (`APP_ENV=production`) refuses to start without:

- `JWT_SECRET_KEY`
- `SIGNING_KEY_ENCRYPTION_KEY` (wraps organization signing keys at rest)
- `DATABASE_URL` pointing at PostgreSQL, with `supabase/migrations/001` and `002` applied
- `FRONTEND_URL` set to the real origin

Never commit `.env`, `backend/.dev_*` or database files; `.gitignore` covers them.

## Documentation

- [IMPLEMENTATION_AUDIT.md](IMPLEMENTATION_AUDIT.md) — what was found, what was changed, what works, what is still incomplete
- [docs/API.md](docs/API.md) — endpoint reference
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — cryptographic and consent flows
