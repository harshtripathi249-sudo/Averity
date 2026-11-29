"""Non-destructive PDF forensic analysis.

Everything produced here is a heuristic indicator for a human to weigh. Indicators never prove
fraud and a document with no indicators is not thereby genuine; authenticity comes only from the
issuer's signature over the exact file hash.
"""
import io
import re
from typing import Any

import pdfplumber
import pymupdf

# Tools that are common for hand-editing documents. Legitimate companies use them too.
EDITING_TOOL_PRODUCERS = (
    "canva",
    "photoshop",
    "illustrator",
    "ilovepdf",
    "smallpdf",
    "sejda",
    "pdfescape",
    "pdf-xchange",
    "foxit phantom",
    "nitro",
    "gimp",
    "inkscape",
)

SUSPICIOUS_SCORE_THRESHOLD = 20

# Raw object markers. Counted on the raw bytes, so compressed object streams can hide them.
_ACTIVE_CONTENT_MARKERS = {
    b"/JavaScript": ("EMBEDDED_JAVASCRIPT", "Embedded JavaScript", 30, "HIGH"),
    b"/JS": ("EMBEDDED_JAVASCRIPT", "Embedded JavaScript", 30, "HIGH"),
    b"/Launch": ("LAUNCH_ACTION", "Launch Action", 30, "HIGH"),
    b"/OpenAction": ("OPEN_ACTION", "Automatic Open Action", 10, "LOW"),
    b"/AA": ("ADDITIONAL_ACTIONS", "Additional Automatic Actions", 10, "LOW"),
}

_EDIT_ANNOTATION_TYPES = {"FreeText", "Stamp", "Redact", "Square", "Ink", "Caret", "StrikeOut"}


def extract_compensation_signals(text: str) -> dict[str, Any]:
    extracted: dict[str, Any] = {}
    ref_match = re.search(r"\b((?:AVERITY|VERIOFFER)-[A-Z0-9]{6,16})\b", text, re.IGNORECASE)
    if ref_match:
        extracted["offer_reference"] = ref_match.group(1).upper()

    ctc_patterns = [
        r"(?:Fixed\s*(?:Annual\s*)?CTC|Fixed\s*Pay|Base\s*Salary)\s*[:\-]?\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d{1,2})?)",
        r"(?:INR|Rs\.?|₹)\s*([\d,]+(?:\.\d{2})?)\s*(?:per\s*annum|p\.a\.|LPA)?",
    ]
    for pat in ctc_patterns:
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            try:
                extracted["detected_fixed_ctc"] = float(m.group(1).replace(",", ""))
                break
            except ValueError:
                pass

    lpa_match = re.search(r"(\d+(?:\.\d{1,2})?)\s*LPA\b", text, re.IGNORECASE)
    if lpa_match and "detected_fixed_ctc" not in extracted:
        extracted["detected_ctc_lpa"] = float(lpa_match.group(1))
    return extracted


def _normalise_words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]{3,}", text.lower())}


class _Findings:
    def __init__(self) -> None:
        self.metadata_flags: list[dict[str, Any]] = []
        self.structural_flags: list[dict[str, Any]] = []
        self.risk_indicators: list[dict[str, Any]] = []
        self.score = 0
        self._codes: set[str] = set()

    def add(self, group: str, code: str, label: str, severity: str, points: int, detail: str) -> None:
        if code in self._codes:
            return
        self._codes.add(code)
        flag = {"code": code, "severity": severity, "detail": detail}
        (self.metadata_flags if group == "metadata" else self.structural_flags).append(flag)
        self.risk_indicators.append(
            {"code": code, "label": label, "points": points, "severity": severity, "group": group, "detail": detail}
        )
        self.score += points


def analyze_pdf_forensics(pdf_bytes: bytes) -> dict[str, Any]:
    f = _Findings()

    # 1. Incremental updates: each save appended after the original adds another %%EOF marker.
    eof_count = pdf_bytes.count(b"%%EOF")
    if eof_count > 1:
        f.add(
            "structure", "INCREMENTAL_UPDATES", "Incremental PDF Updates", "MEDIUM", 20,
            f"{eof_count} %%EOF markers found: the file was saved again after it was first created. "
            "Signing tools and form filling also do this.",
        )

    # 2. Active content markers.
    for marker, (code, label, points, severity) in _ACTIVE_CONTENT_MARKERS.items():
        if re.search(re.escape(marker) + rb"(?![A-Za-z])", pdf_bytes):
            f.add(
                "structure", code, label, severity, points,
                f"The file contains a {marker.decode()} entry. Offer letters do not normally need active content.",
            )

    # 3. PyMuPDF: metadata, fonts, annotations, forms, embedded files, per-page layout.
    doc_meta: dict[str, Any] = {}
    font_names: set[str] = set()
    fonts_per_page: list[int] = []
    page_sizes: set[tuple[int, int]] = set()
    page_count = 0
    mupdf_text_parts: list[str] = []
    annotation_types: dict[str, int] = {}
    embedded_file_count = 0
    is_form = False
    image_only_pages = 0

    try:
        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        try:
            page_count = doc.page_count
            doc_meta = doc.metadata or {}
            embedded_file_count = doc.embfile_count()
            is_form = bool(doc.is_form_pdf)
            for page in doc:
                text = page.get_text("text") or ""
                mupdf_text_parts.append(text)
                page_fonts = {str(font[3]) for font in page.get_fonts() if len(font) >= 4 and font[3]}
                font_names |= page_fonts
                fonts_per_page.append(len(page_fonts))
                page_sizes.add((round(page.rect.width), round(page.rect.height)))
                if len(text.strip()) < 20 and page.get_images():
                    image_only_pages += 1
                for annot in page.annots() or []:
                    kind = annot.type[1] if annot.type else "Unknown"
                    annotation_types[kind] = annotation_types.get(kind, 0) + 1
        finally:
            doc.close()
    except Exception as exc:
        f.add(
            "structure", "MALFORMED_STRUCTURE", "Unexpected PDF Structure", "HIGH", 30,
            f"The PDF could not be cleanly parsed ({type(exc).__name__}).",
        )

    # 4. Independent text extraction with pdfplumber, compared against PyMuPDF.
    plumber_text = ""
    plumber_ok = True
    try:
        with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
            for p in pdf.pages:
                plumber_text += (p.extract_text() or "") + "\n"
    except Exception:
        plumber_ok = False

    mupdf_text = "\n".join(mupdf_text_parts).strip()
    combined_text = mupdf_text or plumber_text.strip()

    text_overlap = None
    if plumber_ok and mupdf_text and plumber_text.strip():
        a, b = _normalise_words(mupdf_text), _normalise_words(plumber_text)
        if a and b:
            text_overlap = round(len(a & b) / len(a | b), 2)
            if text_overlap < 0.6:
                f.add(
                    "structure", "TEXT_EXTRACTION_MISMATCH", "Text Extraction Inconsistency", "MEDIUM", 15,
                    f"Two independent parsers agree on only {int(text_overlap * 100)}% of the words. "
                    "This can indicate hidden or overlaid text, or simply an unusual font encoding.",
                )

    if page_count > 0 and len(combined_text) < 40:
        f.add(
            "structure", "LOW_EXTRACTABLE_TEXT", "Image / Scanned PDF", "LOW", 10,
            "Very little selectable text was found; the document is probably a scan or an image. "
            "Text-based checks could not be performed.",
        )
    elif image_only_pages and image_only_pages < page_count:
        f.add(
            "structure", "MIXED_IMAGE_PAGES", "Mixed Text and Image Pages", "LOW", 10,
            f"{image_only_pages} of {page_count} pages contain only an image while others contain text; "
            "a page may have been replaced.",
        )

    if len(page_sizes) > 1:
        f.add(
            "structure", "INCONSISTENT_PAGE_SIZES", "Inconsistent Page Sizes", "LOW", 10,
            f"Pages use {len(page_sizes)} different sizes, which can happen when pages from another file are inserted.",
        )

    edit_annotations = {k: v for k, v in annotation_types.items() if k in _EDIT_ANNOTATION_TYPES}
    if edit_annotations:
        summary = ", ".join(f"{count}× {kind}" for kind, count in sorted(edit_annotations.items()))
        f.add(
            "structure", "OVERLAY_ANNOTATIONS", "Overlay Annotations", "MEDIUM", 20,
            f"Annotations that can cover or replace visible content were found ({summary}).",
        )

    if embedded_file_count:
        f.add(
            "structure", "EMBEDDED_FILES", "Embedded File Attachments", "MEDIUM", 15,
            f"The PDF carries {embedded_file_count} embedded file attachment(s).",
        )

    if is_form:
        f.add(
            "structure", "FILLABLE_FORM", "Fillable Form Fields", "LOW", 10,
            "The document has editable form fields, so displayed values can be changed without redrawing the page.",
        )

    if len(font_names) > 6:
        f.add(
            "structure", "FONT_VARIANCE", "Many Distinct Fonts", "MEDIUM", 15,
            f"{len(font_names)} distinct fonts are used. Text pasted over an existing document often brings its own font.",
        )

    # 5. Metadata.
    creator = (doc_meta.get("creator") or "").strip()
    producer = (doc_meta.get("producer") or "").strip()
    creation_date = (doc_meta.get("creationDate") or "").strip()
    mod_date = (doc_meta.get("modDate") or "").strip()

    if not creator and not producer:
        f.add(
            "metadata", "MISSING_METADATA", "Stripped / Missing Metadata", "LOW", 15,
            "Creator and Producer fields are empty. Some tools strip metadata on export.",
        )

    combined_tools = f"{creator} {producer}".lower()
    for tool in EDITING_TOOL_PRODUCERS:
        if tool in combined_tools:
            f.add(
                "metadata", "EDITING_TOOL_METADATA", "Editing Tool in Metadata", "MEDIUM", 20,
                f"Metadata references '{tool}', a design or PDF-editing tool. Many small employers "
                "also produce offer letters this way.",
            )
            break

    if creation_date and mod_date and creation_date != mod_date:
        f.add(
            "metadata", "MODIFIED_AFTER_CREATION", "Modified After Creation", "MEDIUM", 15,
            f"Modification timestamp ({mod_date}) differs from creation timestamp ({creation_date}).",
        )

    extracted_fields = extract_compensation_signals(combined_text)
    extracted_fields.update(
        {
            "page_count": page_count,
            "font_count": len(font_names),
            "fonts": sorted(font_names)[:12],
            "fonts_per_page": fonts_per_page[:20],
            "metadata": {
                "creator": creator,
                "producer": producer,
                "creationDate": creation_date,
                "modDate": mod_date,
                "title": (doc_meta.get("title") or "").strip(),
                "author": (doc_meta.get("author") or "").strip(),
            },
            "structure": {
                "eof_markers": eof_count,
                "annotation_types": annotation_types,
                "embedded_files": embedded_file_count,
                "has_form_fields": is_form,
                "image_only_pages": image_only_pages,
                "parser_text_overlap": text_overlap,
            },
        }
    )

    return {
        "metadata_flags": f.metadata_flags,
        "structural_flags": f.structural_flags,
        "extracted_fields": extracted_fields,
        "risk_indicators": f.risk_indicators,
        "indicator_score": min(f.score, 100),
    }
