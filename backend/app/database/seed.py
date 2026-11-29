from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from sqlalchemy.orm import Session

from app.audit.service import record_audit_event
from app.auth.security import hash_password
from app.core.storage import save_private_document
from app.cryptography.keys import (
    build_canonical_offer_payload,
    get_active_signing_key,
    sha256_bytes,
    sign_payload,
)
from app.database.models import (
    FraudReport,
    Offer,
    Organization,
    OrganizationMember,
    User,
    new_uuid,
)
from app.offers.pdf_generator import generate_offer_pdf


def ensure_demo_seed(db: Session) -> None:
    """Seed initial development demo accounts and a sample verified offer if DB is empty."""
    if db.query(User).count() > 0:
        return

    now = datetime.now(timezone.utc).replace(microsecond=0)
    demo_pw = hash_password("AverityDemo#2026")

    admin_user = User(
        email="admin@razorpay-demo.in",
        full_name="Vikram Mehta",
        role="COMPANY_ADMIN",
        password_hash=demo_pw,
        email_verified_at=now,
    )
    hr_user = User(
        email="hr@stripe-demo.in",
        full_name="Ananya Sharma",
        role="HR",
        password_hash=demo_pw,
        email_verified_at=now,
    )
    candidate_user = User(
        email="rohan.deshmukh@example.in",
        full_name="Rohan Deshmukh",
        role="CANDIDATE",
        password_hash=demo_pw,
        email_verified_at=now,
    )
    mod_user = User(
        email="moderator@averity.trust",
        full_name="Kavita Nair (Trust Officer)",
        role="MODERATOR",
        password_hash=demo_pw,
        email_verified_at=now,
    )
    db.add_all([admin_user, hr_user, candidate_user, mod_user])
    db.flush()

    org = Organization(
        name="Razorpay Talent Demo Pvt Ltd",
        domain="razorpay-demo.in",
        official_email="admin@razorpay-demo.in",
        website="https://razorpay.com",
        registration_identifier="U72900KA2014PTC077211",
        country="India",
        verification_status="VERIFIED",
        verified_at=now,
    )
    db.add(org)
    db.flush()

    db.add(
        OrganizationMember(
            organization_id=org.id,
            user_id=admin_user.id,
            member_role="ADMIN",
            membership_status="ACTIVE",
            can_sign_offers=True,
            invited_by=admin_user.id,
        )
    )

    hr_org = Organization(
        name="Stripe India Demo Pvt Ltd",
        domain="stripe-demo.in",
        official_email="hr@stripe-demo.in",
        website="https://stripe.com",
        country="India",
        verification_status="VERIFIED",
        verified_at=now,
    )
    db.add(hr_org)
    db.flush()

    db.add(
        OrganizationMember(
            organization_id=hr_org.id,
            user_id=hr_user.id,
            member_role="SIGNER",
            membership_status="ACTIVE",
            can_sign_offers=True,
            invited_by=hr_user.id,
        )
    )

    # Issue a genuine signed offer to Rohan Deshmukh
    offer_id = new_uuid()
    offer_ref = "AVERITY-DEMO2026A1"
    expires_at = now + timedelta(days=30)
    fixed_ctc = Decimal("3800000.00")
    variable_ctc = Decimal("400000.00")
    bonus = Decimal("200000.00")

    pdf_bytes = generate_offer_pdf(
        offer_reference=offer_ref,
        organization_name=org.name,
        organization_domain=org.domain,
        candidate_name=candidate_user.full_name,
        candidate_email=candidate_user.email,
        role_title="Senior Backend Engineer",
        department="Core Payments",
        employment_type="FULL_TIME",
        location="Bengaluru, India",
        fixed_ctc=fixed_ctc,
        variable_ctc=variable_ctc,
        bonus=bonus,
        esop_details="4,000 RSUs vesting over 4 years",
        currency="INR",
        joining_date=date(2027, 1, 15),
        issued_at=now,
        expires_at=expires_at,
        additional_terms="Standard confidentiality and background verification terms apply.",
    )
    file_sha256 = sha256_bytes(pdf_bytes)
    key_record = get_active_signing_key(db, org.id)
    canonical_payload = build_canonical_offer_payload(
        offer_id=offer_id,
        offer_reference=offer_ref,
        organization_id=org.id,
        issuer_id=admin_user.id,
        file_sha256=file_sha256,
        candidate_name=candidate_user.full_name,
        candidate_email=candidate_user.email,
        role_title="Senior Backend Engineer",
        department="Core Payments",
        employment_type="FULL_TIME",
        location="Bengaluru, India",
        fixed_ctc=fixed_ctc,
        variable_ctc=variable_ctc,
        bonus=bonus,
        currency="INR",
        joining_date=date(2027, 1, 15),
        issued_at=now,
        expires_at=expires_at,
        signing_key_id=key_record.key_id,
    )
    sig_b64 = sign_payload(key_record, canonical_payload)
    key_id = key_record.key_id
    storage_path = save_private_document(pdf_bytes, ext=".pdf")

    offer = Offer(
        id=offer_id,
        organization_id=org.id,
        candidate_id=candidate_user.id,
        issuer_id=admin_user.id,
        offer_reference=offer_ref,
        candidate_name=candidate_user.full_name,
        candidate_email=candidate_user.email,
        role_title="Senior Backend Engineer",
        department="Core Payments",
        employment_type="FULL_TIME",
        location="Bengaluru, India",
        fixed_ctc=fixed_ctc,
        variable_ctc=variable_ctc,
        bonus=bonus,
        esop_details="4,000 RSUs vesting over 4 years",
        currency="INR",
        joining_date=date(2027, 1, 15),
        issued_at=now,
        expires_at=expires_at,
        offer_status="ACTIVE",
        file_sha256=file_sha256,
        file_storage_path=storage_path,
        signing_key_id=key_id,
        signature=sig_b64,
        signed_payload=canonical_payload,
    )
    db.add(offer)
    db.flush()

    db.add(
        FraudReport(
            reporter_id=candidate_user.id,
            target_type="DOMAIN",
            target_identifier="hr-google-careers.in",
            report_category="PAYMENT_DEMAND",
            description="Received an unsolicited offer letter demanding INR 15,000 refundable security deposit for laptop dispatch.",
            evidence_references=[],
            report_status="SUBMITTED",
        )
    )

    record_audit_event(
        db,
        action="OFFER_SIGNED",
        resource_type="offer",
        resource_id=offer.id,
        actor_id=admin_user.id,
        organization_id=org.id,
        event_metadata={"offer_reference": offer_ref, "file_sha256": file_sha256, "signing_key_id": key_id},
    )
    db.commit()
