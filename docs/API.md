# AVerity API Reference

Base URL: `http://localhost:8000`. Interactive docs (non-production only): `/docs`.

- **Authentication:** `Authorization: Bearer <access_token>` from `/auth/login` or `/auth/register`. Sessions last `ACCESS_TOKEN_EXPIRE_MINUTES` (default 8 h) and are invalidated server-side by `/auth/logout`.
- **Roles:** `CANDIDATE`, `HR`, `COMPANY_ADMIN`, `MODERATOR`. The role is read from the database on every request, never from the token.
- **Errors:** JSON `{"detail": "..."}`. `401` not signed in or session ended, `403` not allowed, `404` not found or not yours, `409` state conflict, `410` expired, `413` file too large, `422` validation, `429` rate limited.
- **Caching:** every `/api/` response is `Cache-Control: no-store`.

All paths below are prefixed with `/api/v1`.

## Authentication

| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/auth/register` | public | `{email, password, full_name, role}`. Role is `CANDIDATE`, `HR` or `COMPANY_ADMIN`; `MODERATOR` cannot be self-registered. Password: 8–128 chars with a letter and a digit. |
| POST | `/auth/login` | public | `{email, password}`. 5 failed attempts lock the email for 15 minutes (`429`). |
| POST | `/auth/logout` | signed in | Revokes the current token. |
| GET | `/auth/me` | signed in | Profile, organization, `member_role`, `can_sign_offers`. |

## Organizations

| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/organizations` | COMPANY_ADMIN | Registers an organization as `PENDING`. One organization per user, one per domain. |
| GET | `/organizations` | MODERATOR | `?status=PENDING\|VERIFIED\|REJECTED\|SUSPENDED`. |
| GET | `/organizations/me` | signed in | Caller's organization and membership. |
| POST | `/organizations/verify` | MODERATOR | `{organization_id, status, verification_evidence}`. Organizations cannot verify themselves. |
| GET | `/organizations/members` | active member | Members of the caller's organization. |
| POST | `/organizations/members/invite` | org ADMIN | `{email, member_role: ADMIN\|SIGNER\|HR_VIEWER}`. Target must be an HR / Company Admin account with no organization. |
| PATCH | `/organizations/members/{id}` | org ADMIN | `{membership_status, can_sign_offers, member_role}`. Not on your own membership. |
| GET | `/organizations/signing-keys` | active member | Public keys of the caller's organization. |
| POST | `/organizations/signing-keys/rotate` | org ADMIN | New active key; old key becomes `ROTATED` and still verifies. |
| POST | `/organizations/signing-keys/{key_id}/revoke` | org ADMIN | `{reason}`. Every offer signed with the key verifies as `REVOKED`. |
| GET | `/organizations/{id}` | signed in | Public profile; private fields for members and moderators. |

## Offers

| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/offers/issue` | signer in a VERIFIED org | Generates the PDF + QR, hashes it, signs the canonical payload. |
| GET | `/offers` | candidate / active member | Candidate: own offers. Member: organization's offers. `?q=`, `?status=`. |
| GET | `/offers/{id}` | owner / issuing org | Adds `registry_checks`; adds `shares` for the owning candidate only. |
| GET | `/offers/{id}/pdf` | owner / issuing org | The exact signed bytes. |
| POST | `/offers/{id}/respond` | owning candidate | `{decision: ACCEPTED\|DECLINED}` on an active, unexpired signed offer. |
| PATCH | `/offers/{id}/status` | org member (not viewer) | `ACCEPTED`, `DECLINED` or `EXPIRED`, only from `ACTIVE`. |
| POST | `/offers/{id}/revoke` | org signer | `{reason}`. Terminal. |
| POST | `/offers/upload` | CANDIDATE | Verifies a PDF and stores it in the vault as an UNVERIFIED copy if no record of theirs matches. |

`verification_verdict` on an offer is recomputed on every read from the signed record: `VERIFIED`, `REVOKED`, `EXPIRED` or `UNVERIFIED`.

## Verification

| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/verification/check` | signed in | multipart `file` (PDF ≤ 10 MB, ≤ 60 pages, not encrypted), optional `offer_reference`. |
| GET | `/verification/reports` | signed in | The caller's last 25 reports. |
| GET | `/verification/{report_id}` | uploader | Full report. |
| GET | `/verification/qr/{offer_reference}` | **public** | Registry status only. No candidate or compensation data. |
| GET | `/verification/keys/{key_id}` | **public** | Public key and status, for independent signature checks. |

Verdicts:

| Verdict | Condition |
|---|---|
| `VERIFIED` | Trusted record found, signature valid, issuer verified, key not revoked, uploaded hash equals the signed hash, offer active. |
| `TAMPERED` | Trusted record found (by reference), but the uploaded hash differs. Does not establish intent. |
| `SUSPICIOUS` | No trusted record, and forensic indicator score ≥ 20. Not proof of fraud. |
| `UNVERIFIED` | No trusted record, or a record that cannot be trusted (invalid signature, unverified issuer, altered row). |
| `REVOKED` | Offer revoked, or its signing key revoked. |
| `EXPIRED` | Authentic, but past its validity period. |

The response's `checks` array lists every check with `group` (`integrity`, `signature`, `lifecycle`, `forensics`) and `status` (`PASSED`, `FAILED`, `NOT_PERFORMED`, `INFO`).

### Signed payload (schema 2.0)

Serialized as UTF-8 JSON with sorted keys, separators `,` and `:`, non-ASCII escaped; all values are strings, null or nested objects. Ed25519 signature is over those bytes.

```json
{
  "schema_version": "2.0", "offer_id": "<uuid>", "offer_reference": "AVERITY-XXXXXXXXXX",
  "organization_id": "<uuid>", "issuer_id": "<uuid>", "file_sha256": "<hex>",
  "candidate": {"name": "...", "email_sha256": "<hex of lower-cased email>"},
  "role_title": "...", "department": "...", "employment_type": "FULL_TIME", "location": "...",
  "compensation": {"currency": "INR", "fixed_ctc": "1800000.00", "variable_ctc": "0.00", "bonus": "0.00"},
  "joining_date": "2027-01-15", "issued_at": "<ISO-8601 UTC>", "expires_at": "<ISO-8601 UTC>",
  "signing_key_id": "org-xxxxxxxx-YYYYMMDD-xxxxxxxx"
}
```

## Consent sharing

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/consent/fields` | signed in | Disclosable field keys and labels. |
| POST | `/consent/grant` | CANDIDATE (owner) | `{offer_id, allowed_fields[], recipient_email, recipient_org_name?, purpose?, expiry_hours 1–720, max_views 1–100}`. Returns `share_token` once. Signed offers only. |
| POST | `/consent/requests` | HR / COMPANY_ADMIN | `{candidate_email, requested_fields[], purpose}`. |
| GET | `/consent/requests` | candidate / requester | Received or sent requests. |
| POST | `/consent/requests/{id}/grant` | addressed candidate | `{offer_id, allowed_fields[], expiry_hours, max_views}`. Requester becomes the bound recipient. |
| POST | `/consent/requests/{id}/reject` | addressed candidate | |
| POST | `/consent/share/access` | bound recipient (or owner preview) | `{token}` in the body. Consumes one view. Returns only consented fields plus a `verification` block. |
| POST | `/consent/{token_id}/revoke` | owning candidate | Immediate. |
| GET | `/consent/history` | candidate / recipient | Candidate: links, offer, access log. Recipient: links only, no offer identity. |

Field keys: `employer_name`, `company_domain`, `role_title`, `department`, `employment_type`, `location`, `fixed_ctc`, `variable_ctc`, `bonus`, `esop_details`, `joining_date`, `expires_at`, `offer_status`, `issuer_verification_status`.

The share link format is `<FRONTEND_URL>/share#<token>`. Only `SHA-256(token)` is stored.

## Fraud reports

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/fraud-reports/options` | signed in | Categories and target types. |
| POST | `/fraud-reports` | signed in | `{target_type, target_identifier, report_category, description, forensic_report_id?}`. |
| GET | `/fraud-reports` | signed in | Caller's reports. |
| GET | `/fraud-reports/{id}` | reporter / MODERATOR | With moderation actions (internal notes hidden from the reporter). |
| POST | `/fraud-reports/{id}/evidence` | reporter | multipart `file`: pdf, png, jpg, txt, eml; ≤ 5 files. |
| GET | `/fraud-reports/{id}/evidence/{index}` | reporter / MODERATOR | Always an attachment download. |
| POST | `/fraud-reports/{id}/appeal` | reporter | `{reason}`; only on a `REJECTED` report. |

Statuses: `SUBMITTED`, `UNDER_REVIEW`, `NEEDS_MORE_INFORMATION`, `RESPONSE_REQUESTED`, `CONFIRMED`, `REJECTED`, `APPEALED`, `RESOLVED`.

## Moderation (MODERATOR only)

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/reports` | `?status=`. |
| GET | `/admin/reports/{id}` | Report, evidence list, action history, attached verification result. |
| POST | `/admin/reports/{id}/decision` | `{decision: UNDER_REVIEW\|CONFIRMED\|REJECTED\|RESOLVED, decision_reason (≥10 chars), evidence_summary?, add_to_restricted_registry?}`. |
| POST | `/admin/reports/{id}/request-evidence` | `{message}`. |
| POST | `/admin/reports/{id}/notes` | `{note}`. Internal. |
| GET | `/admin/restricted-registry` | Internal list of human-confirmed targets. There is no public blacklist endpoint. |
| GET | `/admin/audit-logs/verify` | Recomputes the audit hash chain. |

## Audit, dashboard, notifications

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/audit/logs` | signed in | `?limit=1–200&action=`. Moderator: all. Org admin: organization + own. Others: own. Read-only. |
| GET | `/dashboard/summary` | signed in | Role-specific counts computed from stored rows. |
| GET | `/notifications` | signed in | Last 30. |
| POST | `/notifications/read-all` | signed in | |

Audit event actions include: `USER_REGISTERED`, `USER_LOGIN`, `USER_LOGIN_FAILED`, `USER_LOGOUT`, `ORGANIZATION_CREATED`, `ORGANIZATION_VERIFICATION_DECISION`, `ORGANIZATION_MEMBER_ADDED`, `ORGANIZATION_MEMBER_UPDATED`, `SIGNING_KEY_ROTATED`, `SIGNING_KEY_REVOKED`, `OFFER_CREATED`, `OFFER_SIGNED`, `OFFER_PDF_DOWNLOADED`, `OFFER_STATUS_UPDATED`, `OFFER_REVOKED`, `VERIFICATION_PASSED`, `VERIFICATION_FAILED`, `CONSENT_REQUESTED`, `CONSENT_CREATED`, `CONSENT_REJECTED`, `CONSENT_REVOKED`, `SHARED_LINK_ACCESSED`, `SHARED_LINK_ACCESS_DENIED`, `FRAUD_REPORT_SUBMITTED`, `FRAUD_REPORT_EVIDENCE_ATTACHED`, `FRAUD_REPORT_EVIDENCE_VIEWED`, `FRAUD_REPORT_APPEALED`, `MODERATOR_DECISION`, `MODERATOR_REQUESTED_EVIDENCE`, `MODERATOR_NOTE_ADDED`.
