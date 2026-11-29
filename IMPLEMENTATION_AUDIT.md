# AVerity — Implementation Audit

Audit date: 2026-11-29. Scope: every file under `backend/app`, `backend/tests`, `frontend/src`, `supabase/migrations`, `docs`.

Baseline before any change: `pytest` 3 passed; `npm run build` succeeds.

## 1. What is actually built

| Layer | Actual technology |
|---|---|
| Frontend | React 19 + Vite 6 + TypeScript + Tailwind 3 + TanStack Query + React Router 7 |
| Backend | FastAPI + SQLAlchemy 2 + Pydantic 2 |
| Database | SQLite file (`averity_dev.db`) via `Base.metadata.create_all`. A PostgreSQL/Supabase schema exists in `supabase/migrations/001_initial_schema.sql` but nothing runs against it locally. Alembic is installed but not set up. |
| Auth | Local email + password (PBKDF2-SHA256) with HS256 JWTs. Supabase Auth is **not** configured; the backend only accepts a Supabase-signed JWT if `SUPABASE_JWT_SECRET` is set. |
| Crypto | SHA-256 over final PDF bytes, Ed25519 via `cryptography`, canonical JSON payload |
| PDF | ReportLab (generation), PyMuPDF + pdfplumber (analysis), `qrcode` |
| Storage | Local directory (`backend/storage`). Supabase Storage is not integrated. |

The project is a real, API-backed application, not a set of static screens. Most problems are correctness and security defects rather than missing screens.

## 2. Feature classification (state at audit time)

Legend: COMPLETE / PARTIAL / UI ONLY / NOT IMPLEMENTED / INSECURE (incorrect or insecure).

### Phase 1 — Authentication and roles

| Feature | Status | Finding | Files |
|---|---|---|---|
| Registration, login, password hashing | PARTIAL | PBKDF2-SHA256 at 260k iterations (below current OWASP guidance of 600k). No login throttling. Failed logins not audited. | `auth/security.py`, `auth/router.py` |
| Logout / session expiry | INSECURE | Logout only writes an audit row; the JWT stays valid for 24 h. Frontend does not react to an expired token. | `auth/router.py`, `auth/security.py`, `services/api.ts`, `context/AuthContext.tsx` |
| Email verification | NOT IMPLEMENTED | Accounts are auto-marked verified. Offers are matched to candidates by email, so an unverified email can claim offers. Needs an email provider. | `auth/router.py` |
| Role checks on backend | COMPLETE | `require_roles` is used on every privileged route. | `auth/security.py` |
| Organization verification | INSECURE | A `COMPANY_ADMIN` can mark **their own** organization `VERIFIED`. Anyone can register, name an org "Google", self-verify and issue offers that verify as genuine. This defeats the trust model. | `organizations/router.py`, `pages/IssueOfferPage.tsx` |
| Organization isolation | PARTIAL | Cross-org reads are blocked, but membership checks ignore `membership_status`, so a suspended member keeps full access. | `offers/router.py`, `organizations/router.py`, `moderation/router.py` |
| Membership management | PARTIAL | Admin can add any registered user (including candidates, moderators, or members of another org) as an active signer without consent. Admin can demote themselves and leave an org with no admin. Duplicate org domains allowed. No UI to suspend a member. | `organizations/router.py`, `pages/ActivityAndSettingsPages.tsx` |
| Protected frontend routes, role dashboards | PARTIAL | Route guards exist. Moderators have no overview. | `App.tsx`, `pages/DashboardPage.tsx` |
| Supabase Auth | NOT IMPLEMENTED | No Supabase project configured. Not replaced with a competing system; local auth is the only working path. | — |

### Phase 2 — Cryptographic issuance

| Feature | Status | Finding | Files |
|---|---|---|---|
| PDF + QR generation, SHA-256 of final bytes | COMPLETE | QR holds a verification URL only, so there is no circular hash dependency. | `offers/pdf_generator.py` |
| Canonical payload + Ed25519 signature | PARTIAL | Works, but the payload omits the offer UUID, candidate identity, joining date and other structured fields. | `cryptography/keys.py` |
| Signing keys | INSECURE | One global key signs for every organization, and the key row is attached to whichever org signed first. No rotation or revocation. Every HR user can list every key. Dev private key is stored in plaintext in `.dev_ed25519_key.json`, which is **not** in `.gitignore` (nor is `.dev_jwt_secret`). | `cryptography/keys.py`, `offers/router.py`, `.gitignore` |
| Offer reference | INSECURE | `AVERITY-` + 6 hex chars (16.7M values). The public QR endpoint has no rate limit, so references can be enumerated. | `offers/router.py`, `verification/router.py` |
| Offer lifecycle | INSECURE | A revoked offer can be set back to `ACTIVE` through `PATCH /offers/{id}/status`. | `offers/router.py` |

### Phase 3 — Verification engine

| Feature | Status | Finding | Files |
|---|---|---|---|
| Upload validation | PARTIAL | Extension, magic bytes and size are checked, but the whole upload is read into memory before the size check, and malformed PDFs are accepted and analysed. | `core/storage.py`, `verification/router.py` |
| Hash + signature check | PARTIAL | The signature is verified over the stored payload, but the uploaded hash is compared to the DB column, not to the hash inside the signed payload. A changed DB row would still verify. | `verification/router.py` |
| Verdict logic | INSECURE | (a) `TAMPERED` is returned on a hash mismatch even when the signature is invalid or the issuer is unverified. (b) The explanation prints the **signed fixed CTC** of the referenced offer, so any logged-in user can read anyone's salary by supplying an offer reference. (c) A rotated key would make old offers `UNVERIFIED`. | `verification/router.py` |
| Offer status shown in vault | INSECURE | An offer's badge is taken from the **latest upload by any user**. Anyone can upload a junk PDF with a reference and flip a genuine offer to `TAMPERED` for its owner. | `offers/router.py` |
| Vault upload | INSECURE | `POST /offers/upload` returns the full matched offer (compensation, candidate email) to any candidate, not only the owner. | `offers/router.py` |
| Result detail | PARTIAL | Report has two booleans and a paragraph. No per-check passed / failed / not-performed breakdown. | `verification/router.py`, `pages/VerifyPage.tsx` |

### Phase 4 — Forensics

| Feature | Status | Finding | Files |
|---|---|---|---|
| Metadata, producer, timestamps, fonts, incremental updates | COMPLETE | Real PyMuPDF analysis, worded as indicators. | `forensics/analyzer.py` |
| Embedded objects, text-layer comparison, annotations | NOT IMPLEMENTED | pdfplumber is only a fallback; no JavaScript, embedded-file, annotation or form checks. | `forensics/analyzer.py` |
| Separated report sections | PARTIAL | Integrity, signature and forensics are mixed in one block in the UI. | `pages/VerifyPage.tsx` |

### Phase 5 — Candidate vault

| Feature | Status | Finding | Files |
|---|---|---|---|
| List, search, filter, download, QR | COMPLETE | Ownership enforced on the backend. | `offers/router.py`, `pages/OffersPage.tsx` |
| Offer detail and sharing history per offer | NOT IMPLEMENTED | No detail view; sharing activity is only on the consent page. | `pages/OffersPage.tsx` |
| Saving an uploaded PDF to the vault | UI ONLY (unreachable) | Backend route exists but no page calls it. | `pages/VerifyPage.tsx` |

### Phase 6 — Compensation sharing

| Feature | Status | Finding | Files |
|---|---|---|---|
| Field selection, expiry, view limit, hashed token, revocation, recipient binding, server-side filtering | COMPLETE | Token is 256-bit, only its SHA-256 is stored, the view counter is an atomic conditional `UPDATE`. | `consent/router.py` |
| Hidden-field leakage | INSECURE | The certificate always returns `offer_reference`. With it, the recipient can call the public QR endpoint and learn the employer even when the candidate hid it. The recipient's history list also returns `role_title` regardless of consent. | `consent/router.py` |
| Token in logs | INSECURE | The token is a URL path segment (`GET /consent/share/{token}`), so it lands in server access logs and browser history. | `consent/router.py`, `pages/SharedCertificatePage.tsx` |
| Certificate status | INSECURE | "Cryptographically Verified" is shown whenever a signature string exists; nothing is verified. The page hardcodes a `VERIFIED` badge. | `consent/router.py`, `pages/SharedCertificatePage.tsx` |
| Sharing unregistered uploads | INSECURE | A candidate can share an uploaded PDF whose "fixed CTC" is a regex guess, presented on a certificate. | `consent/router.py` |
| Expiry | PARTIAL | Expiry is checked before, not inside, the atomic update. Expired consent requests can still be granted. | `consent/router.py` |

### Phase 7 — Fraud reports and moderation

| Feature | Status | Finding | Files |
|---|---|---|---|
| Submit report, attach evidence, list own reports | COMPLETE | | `fraud_reports/router.py` |
| Categories / target types | PARTIAL | Target type is not validated. No "other" category. | `fraud_reports/router.py` |
| Appeal | INSECURE | Any authenticated user can set any report to `APPEALED`. | `fraud_reports/router.py` |
| Linked forensic report | INSECURE | A reporter can link another user's verification report ID. | `fraud_reports/router.py` |
| Moderator: list, decide, request evidence | COMPLETE | | `moderation/router.py` |
| Moderator: inspect evidence, notes, under-review, history | NOT IMPLEMENTED | Evidence files cannot be downloaded by anyone. No notes. UI has no "under review" action and never shows past actions. | `moderation/router.py`, `pages/ModerationPage.tsx` |
| Blacklist | COMPLETE | Entries are created only by an explicit moderator decision and are visible only to moderators. There is no public blacklist. | `moderation/router.py` |

### Phase 8 — Audit trail

| Feature | Status | Finding | Files |
|---|---|---|---|
| Persisted events with actor, org, action, resource, metadata | COMPLETE | | `audit/service.py` |
| Hash chain | PARTIAL | Hashes are written but **never verified** anywhere, and rows are ordinary editable rows. The UI calls it an "immutable audit chain". | `audit/service.py`, `moderation/router.py`, `pages/ActivityAndSettingsPages.tsx` |
| Activity page | PARTIAL | Shows action and hashes only; no actor or metadata. | `pages/ActivityAndSettingsPages.tsx` |

### Phase 9 — Dashboard and integration

| Feature | Status | Finding | Files |
|---|---|---|---|
| Dashboard numbers | PARTIAL | Derived from real API lists (no hardcoded figures), but "verified" and "flagged" inherit the broken badge logic above. No pending-report count. | `pages/DashboardPage.tsx` |
| Fake indicators | UI ONLY | Sidebar "Ed25519: ACTIVE", top bar "API // SYNCED" and the pulsing dot are static text. | `layouts/AppLayout.tsx` |
| Loading / empty / error states | PARTIAL | Present on most pages; several mutations swallow errors (offer revoke, moderation decisions). | pages |

### Phase 10 — Tests

| Feature | Status | Finding | Files |
|---|---|---|---|
| Automated tests | PARTIAL | 3 end-to-end tests. They rely on self-verification of organizations. No tests for expiry, key rotation, vault isolation, evidence, appeal, or audit verification. | `tests/test_averity_e2e.py` |

## 3. Architectural decisions taken

1. **Organization verification becomes moderator-only.** Options were: keep self-verify behind a demo flag, or remove it. A flag that turns the trust model off is one misconfiguration away from production, so it is removed. Demo flow: company admin registers the org, the moderator approves it.
2. **Per-organization signing keys, private keys encrypted at rest.** Options were: one platform key (current), per-org keys in env vars, or per-org keys in the database wrapped with a key-encryption key (KEK) from the environment. The third supports rotation and revocation without redeploys and keeps the private key on the backend. AES-256-GCM, KEK from `SIGNING_KEY_ENCRYPTION_KEY`. A production deployment should move the KEK to a KMS/HSM.
3. **Share token moves out of the URL path.** It is sent in a POST body and carried in the link as a URL fragment, which browsers never send to servers.
4. **Only issuer-signed offers can be shared.** A certificate built from regex-extracted numbers would mislead the recipient.
5. **SQLite stays the local database.** New columns are added by an additive sync at startup; the PostgreSQL equivalent is `supabase/migrations/002_security_hardening.sql`.

## 4. Phased plan

| Phase | Work |
|---|---|
| 1 | Token revocation on logout, login throttling, stronger PBKDF2, active-membership helper, moderator-only org verification, safe member management, 401 handling in the frontend |
| 2 | Per-org encrypted keys, rotation and revocation, payload v2, longer references, terminal revocation |
| 3 | Single registry check used everywhere, corrected verdict precedence, per-check report, no compensation leak, bounded uploads, malformed-PDF rejection |
| 4 | Embedded-object, annotation, form and text-layer checks; separated report sections |
| 5 | Offer detail with lifecycle and sharing history; save-to-vault |
| 6 | POST token access, no reference leak, real certificate status, atomic expiry, request expiry |
| 7 | Validated categories, evidence download, appeal ownership, notes, under-review, action history, org verification queue |
| 8 | Chain verification endpoint, DB triggers blocking update/delete, richer activity page |
| 9 | Backend dashboard summary, remove static indicators, surface mutation errors |
| 10 | Test suite covering the above, including unauthorized paths |

## 5. Status after implementation

### How it was verified

| Check | Result |
|---|---|
| Backend automated tests (`pytest tests`) | **54 passed**, 0 failed |
| Frontend type-check and production build (`npm run build`) | passes |
| Scripted end-to-end run against a live server (`scripts/demo_e2e.py`) | **17 of 17 steps passed**, on a copy of the existing dev database |
| Upgrade of the existing `averity_dev.db` | columns added in place; the pre-existing demo offer still verifies; audit chain intact |
| Browser click-through of the UI | **not done**. Pages are verified by the type-checker, the build, and the API calls they make being covered by the tests above. Layout and interaction should be checked by hand before a demo. |
| Frontend unit tests | none exist (`npm test` has no test files) |

### Phase results

| Phase | Status | What changed |
|---|---|---|
| 1 Auth and roles | COMPLETE, except email verification and Supabase Auth | Logout revokes the token server-side; 8 h sessions; frontend signs out on any 401. PBKDF2 raised to 600k iterations with rehash on login. Login lockout after 5 failures; failed logins audited. Moderator accounts cannot be self-registered. Organization verification is moderator-only, with a moderator queue. Suspended members lose access everywhere. Members can only be HR / Company Admin accounts with no other organization; admins cannot lock themselves out; one organization per domain. |
| 2 Issuance | COMPLETE | Per-organization Ed25519 keys, private keys AES-256-GCM encrypted at rest, rotation and revocation, public key registry. Payload v2 covers offer ID, candidate, position, compensation, dates and key ID. Signature is self-checked before storing. References are 50-bit random. Revocation is terminal. |
| 3 Verification | COMPLETE | One registry check used by every surface. Corrected verdict precedence. Upload hash compared with the hash inside the signed payload. Edited database rows fail verification. Per-check report. No compensation in any verification response. Uploads by other users no longer change an offer's status. Bounded upload reading; malformed, encrypted and oversized PDFs rejected. Rate limits on verification and the public QR lookup. |
| 4 Forensics | COMPLETE | Added JavaScript / launch / open actions, overlay annotations, embedded files, form fields, page-size and image-page checks, and a PyMuPDF vs pdfplumber text comparison. Results are shown in four separate sections with heuristic wording. Stored reports no longer keep a text excerpt of the document. |
| 5 Vault | COMPLETE | Offer detail panel with compensation, lifecycle, cryptographic record and per-offer sharing activity. Accept / decline. Save-to-vault from the verify page. Backend search and status filters. |
| 6 Sharing | COMPLETE | Token sent in a POST body and carried in the URL fragment. Expiry, revocation and view limit enforced in one atomic update. Certificate no longer leaks the offer reference, and shows the real, current registry status. Recipient history no longer leaks the role. Only signed offers can be shared. Expired requests cannot be granted. Recipient watermark with an explicit note that it does not stop screenshots. |
| 7 Fraud and moderation | COMPLETE | Validated categories and target types. Private evidence download for reporter and moderator. Appeal restricted to the reporter of a rejected report. Linked verification reports must belong to the reporter. Moderator notes, under-review, action history, final-decision guard. Registry entry needs an explicit choice plus written evidence. |
| 8 Audit | COMPLETE | Chain verification endpoint and UI. Database triggers reject UPDATE and DELETE. Strictly increasing timestamps. Activity page shows actor, resource and metadata. UI wording changed from "immutable" to "tamper-evident". |
| 9 Dashboard | COMPLETE | `/dashboard/summary` computes every figure from stored rows for each role, including a moderator overview. Static "API SYNCED" / "Ed25519 ACTIVE" indicators removed. Mutation errors are shown. Notifications have a real unread state. |
| 10 Tests | COMPLETE | 54 tests in five files, covering every item listed in the brief, including unauthorized paths. |

### Fully working features

- Registration, login, logout with server-side session revocation, session expiry, login lockout
- Four roles enforced on the backend; organization-level isolation; member management with suspension
- Moderator-controlled organization verification
- Offer issuance: PDF + QR, SHA-256, Ed25519 over a canonical payload, per-organization keys, rotation, revocation
- Verification with all six verdicts and a per-check breakdown; public QR registry lookup; public key registry
- PDF forensic indicators, reported separately from cryptographic results
- Candidate vault: list, search, filter, detail, PDF download, accept / decline, sharing activity
- Selective compensation sharing: field filtering, recipient binding, expiry, view limit, revocation, access log
- Consent requests from recruiters, with grant / reject
- Fraud reports with evidence, appeal, moderator review workflow, internal restricted registry
- Hash-chained, append-only audit log with verification
- Role-specific dashboards from live data; notifications

### Incomplete features and external dependencies

| Item | Status | What is needed |
|---|---|---|
| **Email address verification** | NOT IMPLEMENTED | Accounts are marked verified at registration. Because offers and share links are matched by email, someone who registers with another person's address before they do would receive offers and certificates addressed to it. Needs an email provider (`EMAIL_PROVIDER_API_KEY`) and a verification-link flow. **Fix this before any real use.** |
| Email delivery of notifications and share links | NOT IMPLEMENTED | Same provider. Notifications are in-app only; the candidate sends the share link themselves. |
| Supabase Auth | NOT INTEGRATED | No Supabase project is configured. The backend accepts Supabase JWTs if `SUPABASE_JWT_SECRET` is set and `users.auth_user_id` matches, but does not provision users from Supabase. Local auth is the working path. |
| Supabase Storage | NOT INTEGRATED | Files are stored in a local directory. Needs a storage adapter and credentials. |
| PostgreSQL | NOT RUN | `supabase/migrations/001` and `002` are provided, but all tests ran on SQLite. Run the suite against PostgreSQL before deploying. |
| Password reset, MFA | NOT IMPLEMENTED | Password reset depends on email delivery. |
| Key-encryption key in a KMS / HSM | NOT IMPLEMENTED | The KEK comes from an environment variable (or a generated file in development). |
| Shared rate limiting | PARTIAL | Limits are per process, in memory. Multiple workers need a shared store such as Redis. |
| OCR for scanned PDFs | NOT IMPLEMENTED | Scanned documents are flagged; their text is not read. |
| External anchoring of the audit chain | NOT IMPLEMENTED | Someone with full database control could rewrite the whole chain. |
| Public blacklist | DISABLED BY DESIGN | Only an internal moderator registry exists. A public list needs a legal review and a published appeal process. |
| Alembic migrations | NOT SET UP | SQLite is upgraded additively at startup; PostgreSQL uses the SQL files. |
| Frontend tests | NONE | |

### Notes for the existing checkout

- **Restart the backend.** A server started before these changes was still running on port 8000 during this work; it is running the old code. Stop it and start it again.
- `backend/averity_dev.db` was upgraded in place (new columns, audit triggers, the old shared key marked verify-only). A copy from before the upgrade is at `backend/averity_dev.pre-upgrade.bak`.
- `backend/.dev_ed25519_key.json` is the old plaintext development key. It is no longer read and can be deleted.
- `GET /offers/signing-keys` moved to `GET /organizations/signing-keys`; `GET /consent/share/{token}` was replaced by `POST /consent/share/access`; `GET /admin/audit-logs` was folded into `GET /audit/logs`.
- Company admins can no longer verify their own organization. New organizations wait in the moderator's *Organizations* queue.
- `tests/test_averity_e2e.py` was replaced by the five test files in `backend/tests/`.
