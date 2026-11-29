import io
from datetime import date, datetime
from decimal import Decimal
from typing import Optional

import qrcode
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from app.core.config import get_settings

settings = get_settings()


def _format_money(amount: Decimal, currency: str) -> str:
    return f"{currency} {amount:,.2f}"


def generate_offer_pdf(
    *,
    offer_reference: str,
    organization_name: str,
    organization_domain: str,
    candidate_name: str,
    candidate_email: str,
    role_title: str,
    department: Optional[str],
    employment_type: str,
    location: Optional[str],
    fixed_ctc: Decimal,
    variable_ctc: Decimal,
    bonus: Decimal,
    esop_details: Optional[str],
    currency: str,
    joining_date: Optional[date],
    issued_at: datetime,
    expires_at: Optional[datetime],
    additional_terms: Optional[str],
) -> bytes:
    """Generate a finalized, professionally formatted Offer Letter PDF with embedded QR code."""
    buffer = io.BytesIO()
    c = canvas.Canvas(buffer, pagesize=A4)
    width, height = A4

    c.setTitle(f"Averity Offer - {offer_reference}")
    c.setAuthor(organization_name)
    c.setCreator("Averity Cryptographic Issuance Engine v1.0")
    c.setSubject(f"Employment Offer {offer_reference}")

    # Top navy header bar
    c.setFillColor(colors.HexColor("#131b2e"))
    c.rect(0, height - 34 * mm, width, 34 * mm, fill=1, stroke=0)

    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 18)
    c.drawString(20 * mm, height - 16 * mm, organization_name)
    c.setFont("Helvetica", 9.5)
    c.setFillColor(colors.HexColor("#bec6e0"))
    c.drawString(20 * mm, height - 23 * mm, f"Verified Issuer Domain: {organization_domain}  |  Issued via Averity Trust Network")

    c.setFillColor(colors.HexColor("#6ffbbe"))
    c.setFont("Helvetica-Bold", 10)
    c.drawRightString(width - 20 * mm, height - 16 * mm, offer_reference)
    c.setFillColor(colors.HexColor("#e2dfff"))
    c.setFont("Helvetica", 8.5)
    c.drawRightString(width - 20 * mm, height - 23 * mm, f"Issued: {issued_at.strftime('%d %b %Y')}")

    # Body
    y = height - 48 * mm
    c.setFillColor(colors.HexColor("#0b1c30"))
    c.setFont("Helvetica-Bold", 15)
    c.drawString(20 * mm, y, "OFFER OF EMPLOYMENT")
    y -= 8 * mm

    c.setFont("Helvetica", 10.5)
    c.setFillColor(colors.HexColor("#45464d"))
    c.drawString(20 * mm, y, f"Dear {candidate_name} ({candidate_email}),")
    y -= 7 * mm
    c.drawString(
        20 * mm,
        y,
        f"We are pleased to offer you the position of {role_title} at {organization_name}.",
    )
    y -= 12 * mm

    # Position & Terms Box
    c.setFillColor(colors.HexColor("#eff4ff"))
    c.roundRect(20 * mm, y - 34 * mm, width - 40 * mm, 36 * mm, 4, fill=1, stroke=0)
    c.setFillColor(colors.HexColor("#0b1c30"))
    c.setFont("Helvetica-Bold", 10.5)
    c.drawString(25 * mm, y - 6 * mm, "POSITION & TENURE DETAILS")

    c.setFont("Helvetica", 9.5)
    c.drawString(25 * mm, y - 14 * mm, f"Role Title: {role_title}")
    c.drawString(110 * mm, y - 14 * mm, f"Department: {department or 'Engineering / Core'}")
    c.drawString(25 * mm, y - 21 * mm, f"Employment Type: {employment_type}")
    c.drawString(110 * mm, y - 21 * mm, f"Location: {location or 'India'}")
    c.drawString(25 * mm, y - 28 * mm, f"Joining Date: {joining_date.strftime('%d %b %Y') if joining_date else 'To be mutually confirmed'}")
    c.drawString(110 * mm, y - 28 * mm, f"Offer Valid Until: {expires_at.strftime('%d %b %Y') if expires_at else 'Open'}")
    y -= 44 * mm

    # Compensation Summary Box
    c.setFillColor(colors.HexColor("#f8f9ff"))
    c.setStrokeColor(colors.HexColor("#c6c6cd"))
    c.roundRect(20 * mm, y - 44 * mm, width - 40 * mm, 46 * mm, 4, fill=1, stroke=1)
    c.setFillColor(colors.HexColor("#0b1c30"))
    c.setFont("Helvetica-Bold", 10.5)
    c.drawString(25 * mm, y - 6 * mm, f"COMPENSATION STRUCTURE ({currency})")

    total_ctc = fixed_ctc + variable_ctc + bonus
    c.setFont("Helvetica", 10)
    c.drawString(25 * mm, y - 15 * mm, "Fixed Annual CTC:")
    c.setFont("Helvetica-Bold", 10)
    c.drawRightString(width - 25 * mm, y - 15 * mm, _format_money(fixed_ctc, currency))

    c.setFont("Helvetica", 10)
    c.drawString(25 * mm, y - 22 * mm, "Variable Compensation:")
    c.drawRightString(width - 25 * mm, y - 22 * mm, _format_money(variable_ctc, currency))

    c.drawString(25 * mm, y - 29 * mm, "Joining / Performance Bonus:")
    c.drawRightString(width - 25 * mm, y - 29 * mm, _format_money(bonus, currency))

    c.setStrokeColor(colors.HexColor("#4b41e1"))
    c.line(25 * mm, y - 33 * mm, width - 25 * mm, y - 33 * mm)
    c.setFont("Helvetica-Bold", 10.5)
    c.setFillColor(colors.HexColor("#4b41e1"))
    c.drawString(25 * mm, y - 40 * mm, "Total Indicative Annual Compensation:")
    c.drawRightString(width - 25 * mm, y - 40 * mm, _format_money(total_ctc, currency))
    y -= 54 * mm

    if esop_details:
        c.setFillColor(colors.HexColor("#0b1c30"))
        c.setFont("Helvetica-Bold", 9.5)
        c.drawString(20 * mm, y, "ESOP / Equity Grant:")
        c.setFont("Helvetica", 9.5)
        c.drawString(62 * mm, y, esop_details[:95])
        y -= 8 * mm

    if additional_terms:
        c.setFillColor(colors.HexColor("#0b1c30"))
        c.setFont("Helvetica-Bold", 9.5)
        c.drawString(20 * mm, y, "Additional Terms:")
        y -= 5 * mm
        c.setFont("Helvetica", 9)
        c.setFillColor(colors.HexColor("#45464d"))
        c.drawString(20 * mm, y, additional_terms[:110])
        y -= 10 * mm

    # Verification QR Code Footer
    verify_url = f"{settings.FRONTEND_URL.rstrip('/')}/verify/{offer_reference}"
    qr = qrcode.QRCode(version=1, box_size=6, border=2)
    qr.add_data(verify_url)
    qr.make(fit=True)
    qr_img = qr.make_image(fill_color="#0b1c30", back_color="white").convert("RGB")
    qr_buf = io.BytesIO()
    qr_img.save(qr_buf, format="PNG")
    qr_buf.seek(0)

    c.setFillColor(colors.HexColor("#eff4ff"))
    c.roundRect(20 * mm, 22 * mm, width - 40 * mm, 36 * mm, 4, fill=1, stroke=0)
    c.drawImage(ImageReader(qr_buf), 24 * mm, 25 * mm, width=30 * mm, height=30 * mm)

    c.setFillColor(colors.HexColor("#0b1c30"))
    c.setFont("Helvetica-Bold", 10)
    c.drawString(58 * mm, 48 * mm, "CRYPTOGRAPHIC VERIFICATION SEAL (AVERITY)")
    c.setFont("Helvetica", 8.5)
    c.setFillColor(colors.HexColor("#45464d"))
    c.drawString(58 * mm, 42 * mm, f"Offer Reference: {offer_reference}")
    c.drawString(58 * mm, 36 * mm, f"Verify at: {verify_url}")
    c.drawString(58 * mm, 30 * mm, "Scan the QR for registry status. Upload this exact PDF on Averity to check its hash and signature.")

    c.showPage()
    c.save()
    return buffer.getvalue()
