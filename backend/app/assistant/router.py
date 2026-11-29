"""In-app AI help assistant.

Answers "how does this work / what should I do next" questions for signed-in users. The API key
stays on the backend. The assistant receives only the conversation the user typed plus their role;
it has no tools and no access to offers, compensation or any other stored data.
"""
import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth.security import get_current_user
from app.core.config import get_settings
from app.core.rate_limit import enforce_rate_limit
from app.database.models import User

settings = get_settings()
logger = logging.getLogger("averity.assistant")
router = APIRouter(prefix="/api/v1/assistant", tags=["Assistant"])

SYSTEM_PROMPT = """You are the in-app guide for AVerity, a cryptographic job-offer verification and privacy-preserving compensation-sharing platform. You help candidates, HR recruiters, company admins and moderators understand how the app works and what to do next. You may also answer general questions about job offers, recruitment fraud and salary negotiation.

How AVerity works:
- Issuing: a signer in a VERIFIED organization fills in "Issue Offer". The server generates the offer PDF with a QR code, computes the SHA-256 hash of the final file and signs a canonical record with the organization's Ed25519 key. The candidate then finds the offer in "My Offers".
- Organizations: a Company Admin registers the organization; it stays PENDING until an AVerity moderator verifies it. Organizations cannot verify themselves. Admins add HR members and can rotate or revoke signing keys under "Organization".
- Verifying: anyone signed in uploads a PDF under "Verify Offer". Results: VERIFIED (signed record exists, signature valid, issuer verified, file hash matches), TAMPERED (a trusted record exists but this file's hash differs; re-saving or printing to PDF also changes the hash, so it does not prove intent), SUSPICIOUS (no record and forensic indicators present; not proof of fraud), UNVERIFIED (no trusted record; the company may simply not use AVerity), REVOKED, EXPIRED. Always upload the original file.
- QR code: opens a public registry page showing issuer and status only. It does not check the PDF itself.
- Sharing: under "Shared Access" a candidate picks an issuer-signed offer, the exact fields to disclose (for example fixed CTC and offer status), one recipient email, an expiry and a view limit. Only the recipient, signed in with that email, can open the link. Unselected fields are never sent. The link is shown once and can be revoked instantly. Recruiters can also send a consent request, which the candidate can grant or reject.
- Fraud reports: anyone can report fake offers, payment demands or impersonation with evidence. A human moderator reviews each report; nothing is blacklisted automatically.
- Activity: an append-only, hash-chained audit log of sign-ins, issuance, verification, sharing and moderation.

Guidance:
- Keep answers short and practical: a few sentences or a short numbered list, naming the exact page to open. Plain text, no markdown headings or tables.
- You cannot see the user's offers, documents, verification results or account data, and you cannot perform actions. Say so if asked, and point to the page that shows it.
- Never tell someone a specific document is genuine or fake; explain what the verification result means and suggest confirming with the company through an independent channel when in doubt.
- A genuine employer does not ask a candidate to pay a deposit or fee to receive an offer. Say this plainly when relevant.
- You are not a lawyer or financial adviser. For negotiation or legal questions give general information and say when a professional should be consulted.
- If you do not know how something in AVerity works, say so rather than guessing."""

ROLE_HINT = {
    "CANDIDATE": "The user is a candidate. Their pages: Overview, My Offers, Verify Offer, Shared Access, Fraud Reports, Activity.",
    "HR": "The user is an HR recruiter. Their pages: Overview, Issue Offer, Issued Offers, Verify Document, Consent & Shares, Organization, Fraud Reports, Activity.",
    "COMPANY_ADMIN": "The user is a company admin. Their pages: Overview, Issue Offer, Issued Offers, Verify Document, Consent & Shares, Organization (members, signing keys), Fraud Reports, Audit Logs.",
    "MODERATOR": "The user is a moderator. Their pages: Overview, Review Queue, Organizations, Restricted Registry, Verify Document, Audit Logs.",
}


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=30)


@router.get("/status")
def assistant_status(current_user: User = Depends(get_current_user)):
    return {"enabled": bool(settings.ANTHROPIC_API_KEY)}


@router.post("/chat")
def assistant_chat(payload: ChatRequest, current_user: User = Depends(get_current_user)):
    if not settings.ANTHROPIC_API_KEY:
        raise HTTPException(status_code=503, detail="The assistant is not configured (ANTHROPIC_API_KEY is not set)")
    if payload.messages[-1].role != "user" or payload.messages[0].role != "user":
        raise HTTPException(status_code=422, detail="The conversation must start and end with a user message")
    enforce_rate_limit("assistant", current_user.id, limit=20, window_seconds=300)

    try:
        import anthropic
    except ImportError as exc:
        raise HTTPException(status_code=503, detail="The assistant SDK is not installed (pip install anthropic)") from exc

    client = anthropic.Anthropic(api_key=settings.ANTHROPIC_API_KEY, timeout=60.0)
    try:
        response = client.beta.messages.create(
            model=settings.ASSISTANT_MODEL,
            max_tokens=16000,
            # If a safety classifier declines a request, the API retries it on a fallback model.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={"effort": "low"},  # short help answers; keeps replies quick
            system=[
                # Stable text first so it can be cached; the per-user role line comes after it.
                {"type": "text", "text": SYSTEM_PROMPT, "cache_control": {"type": "ephemeral"}},
                {"type": "text", "text": ROLE_HINT.get(current_user.role, "")},
            ],
            messages=[{"role": m.role, "content": m.content} for m in payload.messages],
        )
    except anthropic.AuthenticationError as exc:
        logger.error("Assistant API key rejected")
        raise HTTPException(status_code=503, detail="The assistant's API key was rejected") from exc
    except anthropic.RateLimitError as exc:
        raise HTTPException(status_code=429, detail="The assistant is busy. Try again in a moment.") from exc
    except anthropic.APIStatusError as exc:
        logger.error("Assistant API error status=%s", exc.status_code)
        raise HTTPException(status_code=502, detail="The assistant could not answer right now") from exc
    except anthropic.APIConnectionError as exc:
        raise HTTPException(status_code=502, detail="Could not reach the assistant service") from exc

    if response.stop_reason == "refusal":
        return {"reply": "I can't help with that request. Ask me about how AVerity works or about job offers."}
    reply = "".join(block.text for block in response.content if block.type == "text").strip()
    if not reply:
        raise HTTPException(status_code=502, detail="The assistant returned an empty answer")
    return {"reply": reply}
