"""Text of the call's PDF for grants without an official extract (task 1.9).

About 58 % of the grants have no extract (anuncios[].texto), so only the title and a few fields
are embedded and the search finds them less often (docs/search-eval.md, finding 3). The BDNS
detail lists the call's documents (`documentos`); this module downloads the main one, takes its
text with pypdf and stores it in grants.pdf_text. chunk_embed.py then embeds it with
text_source = 'pdf'.

- Only grants with no extract, not cancelled, and not looked at before (pdf_checked_at).
- The main document first ("Documento de la convocatoria en español", "Texto en castellano de la
  convocatoria"...), then other call texts; never annexes or application forms. At most 2 PDFs
  per grant, each at most 10 MB.
- No OCR: a PDF with no extractable text (a scanned page) is skipped.
- Downloads go through BdnsClient: 1 request per second, retries, and an on-disk cache of the
  extracted text (not of the PDF, which would take about 1 GB).

Backfill the grants already loaded, then re-index:
    python -m worker.pdf_text [--limit N]
    python -m worker.chunk_embed
Each ingestion run also calls fill_pdf_texts() for the new grants.
"""

from __future__ import annotations

import argparse
import io
import logging
import os
import re
import unicodedata
from typing import Protocol

import psycopg

log = logging.getLogger(__name__)

MAX_DOCUMENTS = 2  # PDFs tried per grant, best first
MAX_PDF_BYTES = 10_000_000
MAX_PAGES = 20
MAX_CHARS = 8_000  # about the size of an official extract; ~10 chunks
MIN_LETTERS = 200  # less than this: no real text (scanned PDF, image only)

# Document descriptions, compared without accents in upper case.
SPANISH = re.compile(r"\b(ESPANOL|CASTELLANO)\b")
CALL_TEXT = re.compile(r"CONVOCATORIA|BASES|DECRETO|EXTRACTO|RESOLUCION|ACUERDO|TEXTO INTEGRO")
OTHER_LANGUAGE = re.compile(r"COOFICIAL|OTRA LENGUA")
# "ANEXO I SOLICITUD", "MODELO DE SOLICITUD", "CERTIFICADO JUNTA DE GOBIERNO APROBACION BASE"...
NOT_THE_CALL = ("ANEXO", "SOLICITUD", "MODELO", "DECLARACION", "CERTIFICADO", "JUSTIFICACION", "MANTENIMIENTO")


class DocumentSource(Protocol):
    def document_text(self, document_id: int) -> str | None: ...


def _plain(text: str) -> str:
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().upper()


def document_rank(doc: dict) -> int:
    """3 = the call in Spanish, 2 = another call text, 1 = the call in another language, 0 = skip."""
    name = (doc.get("nombreFic") or "").lower()
    if not name.endswith(".pdf") or (doc.get("long") or 0) > MAX_PDF_BYTES:
        return 0
    label = _plain(doc.get("descripcion") or "").strip()
    if label.startswith(NOT_THE_CALL) or not CALL_TEXT.search(label):
        return 0
    if OTHER_LANGUAGE.search(label):
        return 1
    return 3 if SPANISH.search(label) or "TEXTO INTEGRO" in label else 2


def choose_documents(detail: dict) -> list[dict]:
    """The documents worth downloading, best first (at most MAX_DOCUMENTS)."""
    ranked = [(document_rank(d), i, d) for i, d in enumerate(detail.get("documentos") or [])]
    ranked = sorted((r for r in ranked if r[0] > 0), key=lambda r: (-r[0], r[1]))
    return [d for _, _, d in ranked[:MAX_DOCUMENTS]]


def extract_text(data: bytes) -> str | None:
    """Plain text of a PDF (first pages, whitespace collapsed), or None if it has no text."""
    from pypdf import PdfReader  # imported here: only needed when there are PDFs to read

    if not data.startswith(b"%PDF"):
        return None  # not a PDF (an HTML error page, a .docx renamed...)
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            reader.decrypt("")  # many official PDFs are "encrypted" with an empty password
        pages = [page.extract_text() or "" for page in reader.pages[:MAX_PAGES]]
    except Exception as exc:  # pypdf raises many kinds of errors on broken files
        log.warning("Could not read PDF: %s: %s", type(exc).__name__, exc)
        return None
    text = re.sub(r"-\n(?=[a-záéíóúñ])", "", "\n".join(pages))  # words split across lines
    text = re.sub(r"\s+", " ", text).strip()
    if sum(c.isalpha() for c in text) < MIN_LETTERS:
        return None
    if len(text) > MAX_CHARS:
        text = text[:MAX_CHARS].rsplit(" ", 1)[0]
    return text


# ---------- database ----------

PENDING_SQL = """
SELECT bdns_code, raw FROM grants
WHERE full_text IS NULL AND pdf_checked_at IS NULL AND status <> 'cancelled'
ORDER BY bdns_code
"""

SAVE_SQL = "UPDATE grants SET pdf_text = %s, pdf_checked_at = now() WHERE bdns_code = %s"


def text_for_grant(detail: dict, source: DocumentSource) -> str | None:
    for doc in choose_documents(detail):
        text = source.document_text(doc["id"])
        if text:
            return text
    return None


def fill_pdf_texts(conn: psycopg.Connection, source: DocumentSource, limit: int | None = None) -> int:
    """Look at the PDFs of the grants that need it. Returns how many got a text."""
    from worker.bdns import BdnsError

    pending = conn.execute(PENDING_SQL).fetchall()[:limit]
    found = 0
    for i, (code, detail) in enumerate(pending, 1):
        try:
            text = text_for_grant(detail, source)
        except BdnsError as exc:
            log.error("Skipping the PDFs of grant %s for now: %s", code, exc)  # retried next run
            continue
        if text is not None:
            # Some PDFs give NUL characters, which PostgreSQL refuses in a text column (and the
            # text cached before this fix may have them): without this, the whole load failed.
            text = text.replace(chr(0), "") or None
        conn.execute(SAVE_SQL, (text, code))
        found += text is not None
        if i % 50 == 0:
            log.info("PDFs: %s of %s grants looked at, %s with text", i, len(pending), found)
    log.info("PDFs: %s grants looked at, %s with text", len(pending), found)
    return found


def main() -> None:
    from worker.bdns import client_from_env

    parser = argparse.ArgumentParser(description="Take the text of the PDFs of grants without an extract.")
    parser.add_argument("--limit", type=int, help="look at most at this many grants")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("pypdf").setLevel(logging.ERROR)  # noisy about harmless format quirks

    from worker.runs import INGEST_LOCK_ID

    with psycopg.connect(os.environ["GRANTS_DB_URL"], autocommit=True) as conn:
        # Same lock as an ingestion run, which also downloads PDFs: never two downloaders at
        # once, so the BDNS never gets more than 1 request per second from GrantLens.
        if not conn.execute("SELECT pg_try_advisory_lock(%s)", (INGEST_LOCK_ID,)).fetchone()[0]:
            raise SystemExit("An ingestion run is in progress; try again when it finishes")
        try:
            fill_pdf_texts(conn, client_from_env(), args.limit)
        finally:
            conn.execute("SELECT pg_advisory_unlock(%s)", (INGEST_LOCK_ID,))


if __name__ == "__main__":
    main()
