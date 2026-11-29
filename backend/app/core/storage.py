import uuid
from pathlib import Path

import pymupdf
from fastapi import HTTPException, UploadFile, status

from app.core.config import get_settings

settings = get_settings()

PDF_MAGIC = b"%PDF-"
ALLOWED_EVIDENCE_PREFIXES = {
    ".pdf": b"%PDF-",
    ".png": b"\x89PNG\r\n\x1a\n",
    ".jpg": b"\xff\xd8\xff",
    ".jpeg": b"\xff\xd8\xff",
    ".txt": None,
    ".eml": None,
}


def safe_display_filename(filename: str | None, default: str) -> str:
    """Strip any client-supplied path and control characters; the name is only ever displayed."""
    name = Path((filename or default).replace("\\", "/")).name
    name = "".join(ch for ch in name if ch.isprintable()).strip()
    return (name or default)[:200]


async def read_upload_limited(file: UploadFile, max_bytes: int | None = None) -> bytes:
    """Read an upload in chunks and stop as soon as it exceeds the size limit."""
    limit = max_bytes or settings.max_upload_bytes
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > limit:
            raise HTTPException(
                status_code=413,
                detail=f"File exceeds maximum size of {settings.MAX_UPLOAD_SIZE_MB} MB",
            )
        chunks.append(chunk)
    return b"".join(chunks)


def validate_pdf_structure(content: bytes) -> None:
    """Reject files that are not parseable PDFs, are encrypted, or are unreasonably large to analyse."""
    try:
        doc = pymupdf.open(stream=content, filetype="pdf")
    except Exception:
        raise HTTPException(status_code=400, detail="Malformed PDF: the file could not be parsed")
    try:
        if doc.needs_pass or doc.is_encrypted:
            raise HTTPException(status_code=400, detail="Password-protected PDFs cannot be verified")
        if doc.page_count < 1:
            raise HTTPException(status_code=400, detail="Malformed PDF: the document has no pages")
        if doc.page_count > settings.MAX_PDF_PAGES:
            raise HTTPException(
                status_code=400,
                detail=f"PDF has more than {settings.MAX_PDF_PAGES} pages and cannot be analysed",
            )
    finally:
        doc.close()


def validate_pdf_upload(content: bytes, filename: str) -> None:
    if len(content) == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty")
    if len(content) > settings.max_upload_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds maximum size of {settings.MAX_UPLOAD_SIZE_MB} MB",
        )
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only PDF files are accepted")
    if not content.startswith(PDF_MAGIC):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid PDF file signature (file does not start with %PDF-)",
        )
    validate_pdf_structure(content)


def validate_evidence_upload(content: bytes, filename: str) -> str:
    if len(content) == 0:
        raise HTTPException(status_code=400, detail="Uploaded evidence file is empty")
    if len(content) > settings.max_upload_bytes:
        raise HTTPException(status_code=413, detail=f"File exceeds {settings.MAX_UPLOAD_SIZE_MB} MB")
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EVIDENCE_PREFIXES:
        raise HTTPException(
            status_code=400,
            detail="Unsupported evidence file type. Allowed: .pdf, .png, .jpg, .jpeg, .txt, .eml",
        )
    magic = ALLOWED_EVIDENCE_PREFIXES[ext]
    if magic and not content.startswith(magic):
        raise HTTPException(status_code=400, detail=f"File content does not match {ext} signature")
    if magic is None:
        # Text evidence (.txt / .eml) must actually be text.
        if b"\x00" in content:
            raise HTTPException(status_code=400, detail=f"File content does not look like a {ext} text file")
        try:
            content.decode("utf-8")
        except UnicodeDecodeError:
            raise HTTPException(status_code=400, detail=f"{ext} evidence must be UTF-8 text")
    return ext


def save_private_document(content: bytes, ext: str = ".pdf") -> str:
    """Save file to private local storage with random UUID name (never exposed publicly)."""
    base_dir = Path(settings.LOCAL_STORAGE_DIR).resolve()
    base_dir.mkdir(parents=True, exist_ok=True)
    safe_name = f"{uuid.uuid4().hex}{ext}"
    target = (base_dir / safe_name).resolve()
    if base_dir not in target.parents:
        raise HTTPException(status_code=400, detail="Invalid storage path")
    target.write_bytes(content)
    return safe_name


def read_private_document(storage_key: str) -> bytes:
    base_dir = Path(settings.LOCAL_STORAGE_DIR).resolve()
    target = (base_dir / Path(storage_key).name).resolve()
    if not target.exists() or base_dir not in target.parents:
        raise HTTPException(status_code=404, detail="Stored document not found")
    return target.read_bytes()
