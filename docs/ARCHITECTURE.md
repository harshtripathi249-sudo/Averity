# AVerity Architecture

## Components

1. **Frontend (`frontend/`)** — React + Vite + TypeScript. Holds no secrets and makes no trust decisions; every permission and every field filter is enforced by the API.
2. **Backend (`backend/app/`)** — FastAPI. One package per domain: `auth`, `organizations`, `offers`, `cryptography`, `verification`, `forensics`, `consent`, `fraud_reports`, `moderation`, `audit`, `dashboard`.
3. **Database** — SQLAlchemy models in `database/models.py`. SQLite locally (`database/migrate.py` creates and additively upgrades it); PostgreSQL / Supabase via `supabase/migrations/`.
4. **Storage** — offer PDFs and fraud-report evidence in a private local directory under random names. Files are served only through authorized API routes.

## Trust model

A document is `VERIFIED` only when all of these hold:

1. A record signed by an organization exists for it.
2. The Ed25519 signature over the canonical payload validates with that organization's registered public key.
3. The key belongs to the issuing organization and is not revoked.
4. The organization is `VERIFIED`, a status only a moderator can set.
5. The database row still equals the signed payload (so editing the row does not help an attacker).
6. The uploaded file's SHA-256 equals the hash inside the signed payload.
7. The offer is not revoked or expired.

`verification/service.py::evaluate_offer_record` computes points 1–5 and 7 and is the only place that does. The vault, the QR page, the upload pipeline, the dashboard and the compensation certificate all call it.

## Offer issuance

1. An active member with signing permission, in a `VERIFIED` organization, submits the offer.
2. The backend generates an offer UUID and a reference (`AVERITY-` + 10 random characters, 50 bits).
3. ReportLab renders the final PDF. Its QR code contains only `{FRONTEND_URL}/verify/{reference}`. The hash is never embedded in the document, so there is no circular dependency.
4. `file_sha256 = SHA-256(pdf_bytes)`.
5. The canonical payload (schema 2.0, see `docs/API.md`) is built: offer ID, reference, organization ID, issuer ID, file hash, candidate name and a hash of the email, role and position fields, compensation as fixed two-decimal strings, joining date, UTC timestamps, signing key ID.
6. The payload is serialized deterministically (sorted keys, compact separators, ASCII-escaped) and signed with the organization's active Ed25519 key.
7. The signature is verified against the public key before anything is stored.
8. The PDF, the row, the payload and the signature are saved; `OFFER_CREATED` and `OFFER_SIGNED` audit events are appended.

## Signing keys

- One or more keys per organization; exactly one is `ACTIVE` and signs.
- Private keys are generated on the backend, wrapped with AES-256-GCM under `SIGNING_KEY_ENCRYPTION_KEY` (the key ID is bound as associated data) and stored as ciphertext. They are never serialized to an API response.
- **Rotation** marks the active key `ROTATED` and creates a new one. Rotated keys still verify existing offers.
- **Revocation** marks a key `REVOKED` and deletes its ciphertext. Every offer signed with it verifies as `REVOKED`.
- Public keys are available at `GET /api/v1/verification/keys/{key_id}`.

Production note: the key-encryption key should come from a KMS or HSM rather than an environment variable.

## Verification of an uploaded PDF

1. Read at most the size limit; check extension, `%PDF-` signature, parseability, not encrypted, page limit.
2. SHA-256 of the bytes.
3. Forensic analysis (below), including reading an offer reference from the text.
4. Look up a signed record by exact hash, otherwise by reference.
5. Evaluate the record, compare hashes, decide the verdict, and store a report with every check as `PASSED`, `FAILED`, `NOT_PERFORMED` or `INFO`.

When a record is found only by reference, the response contains the issuer and the verdict but nothing from the record's contents.

## PDF forensics

`forensics/analyzer.py` looks at: incremental saves (`%%EOF` count), JavaScript / launch / automatic actions, overlay annotations, embedded files, form fields, page-size consistency, image-only pages, font count, text agreement between PyMuPDF and pdfplumber, producer/creator metadata and creation vs modification timestamps.

Each finding is an indicator with points. A score of 20 or more makes an **unregistered** document `SUSPICIOUS`. Indicators never produce `TAMPERED` or `VERIFIED`, and never change the verdict of a document that has a trusted record.

## Consent-based sharing

1. The candidate selects one of their issuer-signed offers, the fields, a recipient email, an expiry and a view limit.
2. The backend generates a 256-bit random token, stores only its SHA-256, and returns the token once.
3. The link is `/share#<token>`. The fragment is not sent to any server; the page posts the token in a request body.
4. On each access the backend checks the signed-in user's email against the bound recipient, then runs one conditional `UPDATE` that requires not-revoked, not-expired and views-below-limit and increments the counter. Concurrent requests cannot exceed the limit.
5. The response is built field by field from the consented list. It never contains the offer reference or ID, since either would identify the employer through the public QR lookup.
6. The certificate carries the current registry status, so a revoked offer is shown as revoked.
7. Every success and failure is recorded as a consent event and an audit event.

The recipient watermark is a deterrent. It does not prevent screenshots or copying.

## Fraud reports and moderation

Reports move through `SUBMITTED → UNDER_REVIEW → (NEEDS_MORE_INFORMATION) → CONFIRMED | REJECTED | RESOLVED`, with `APPEALED` available to the reporter after a rejection. Every moderator action stores the moderator, a reason and a timestamp.

The restricted registry is internal to moderators. An entry is created only when a moderator confirms a report **and** explicitly asks for the entry with a written evidence summary. There is no public blacklist.

## Audit log

Each event stores `previous_hash` and `event_hash = SHA-256(canonical JSON of {previous_hash, actor, organization, action, resource, metadata, timestamp})`. Database triggers reject `UPDATE` and `DELETE` on the table. `GET /api/v1/admin/audit-logs/verify` recomputes the chain and reports the first broken link.

This makes the log tamper-evident. It is not tamper-proof: someone with full database control could drop the triggers and rewrite the entire chain. Anchoring the head hash in an external system would close that gap.
