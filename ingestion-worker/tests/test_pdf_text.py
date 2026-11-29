"""Tests for the PDF text of grants without an extract (task 1.9)."""

import io

import httpx
from pypdf import PdfWriter
from worker.bdns import BdnsClient, BdnsError
from worker.chunk_embed import GrantToIndex, build_text
from worker.pdf_text import MAX_CHARS, choose_documents, document_rank, extract_text, fill_pdf_texts

CALL_TEXT = (
    "CONVOCATORIA DE SUBVENCIONES PARA EL FOMENTO DEL AUTOEMPLEO. Primera. Objeto. "
    "Ayudas a personas desempleadas que se den de alta como autónomas en el municipio. "
)


def text_pdf(text: str) -> bytes:
    """A real one-page PDF with `text` in it, built by hand (pypdf can read but not typeset)."""
    stream = f"BT /F1 9 Tf 20 800 Td ({text}) Tj ET".encode("latin-1")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    ]
    out, offsets = io.BytesIO(), []
    out.write(b"%PDF-1.4\n")
    for number, body in enumerate(objects, 1):
        offsets.append(out.tell())
        out.write(b"%d 0 obj\n" % number + body + b"\nendobj\n")
    xref = out.tell()
    out.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1))
    out.write(b"".join(b"%010d 00000 n \n" % o for o in offsets))
    out.write(b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref))
    return out.getvalue()


def blank_pdf() -> bytes:
    """A PDF with no text at all, like a scanned page."""
    writer, out = PdfWriter(), io.BytesIO()
    writer.add_blank_page(width=595, height=842)
    writer.write(out)
    return out.getvalue()


def doc(id_, label, name="convocatoria.pdf", size=300_000):
    return {"id": id_, "descripcion": label, "nombreFic": name, "long": size}


# ---------- which documents ----------


def test_document_rank_prefers_the_call_in_spanish():
    assert document_rank(doc(1, "Documento de la convocatoria en español")) == 3
    assert document_rank(doc(1, "Texto en castellano de la convocatoria")) == 3
    assert document_rank(doc(1, "Bases de la convocatoria")) == 2
    assert document_rank(doc(1, "Documento de la convocatoria en lengua cooficial")) == 1


def test_annexes_forms_word_files_and_huge_pdfs_are_skipped():
    assert document_rank(doc(1, "ANEXO I SOLICITUD")) == 0
    assert document_rank(doc(1, "Modelo de solicitud")) == 0
    assert document_rank(doc(1, "Certificado Junta de Gobierno aprobación bases")) == 0
    assert document_rank(doc(1, "Declaración responsable")) == 0
    assert document_rank(doc(1, "Texto en castellano de la convocatoria", name="conv.docx")) == 0
    assert document_rank(doc(1, "Texto en castellano de la convocatoria", size=20_000_000)) == 0


def test_choose_documents_best_first_and_at_most_two():
    detail = {"documentos": [
        doc(1, "Anexo II"),
        doc(2, "Texto en otra lengua de la convocatoria"),
        doc(3, "Decreto de aprobación de las bases"),
        doc(4, "Documento de la convocatoria en español"),
    ]}  # fmt: skip
    assert [d["id"] for d in choose_documents(detail)] == [4, 3]
    assert choose_documents({"documentos": None}) == []


# ---------- text ----------


def test_extract_text_reads_a_pdf_with_text():
    assert extract_text(text_pdf(CALL_TEXT * 3)).startswith("CONVOCATORIA DE SUBVENCIONES")


def test_pdf_without_text_is_skipped():
    assert extract_text(blank_pdf()) is None  # no OCR
    assert extract_text(text_pdf("Página 1")) is None  # almost no letters
    assert extract_text(b"<html>Error</html>") is None  # not a PDF
    assert extract_text(b"%PDF-1.4 broken") is None  # unreadable


def test_long_pdf_text_is_cut_between_words():
    text = extract_text(text_pdf(CALL_TEXT * 100))
    assert len(text) <= MAX_CHARS
    assert not text.endswith(" ")


def test_pdf_text_is_embedded_when_there_is_no_extract():
    base = dict(
        bdns_code="1", title="Autoempleo 2026", region="Galicia", beneficiary_types=[], deadline=None,
        deadline_text=None, issuing_body=None, purpose=None, regulatory_bases=None, start_text=None,
    )  # fmt: skip
    text, source = build_text(GrantToIndex(**base, full_text=None, pdf_text="Texto del PDF"))
    assert source == "pdf" and text.endswith("Texto del PDF")

    _, source = build_text(GrantToIndex(**base, full_text="Extracto oficial", pdf_text="Texto del PDF"))
    assert source == "extract"  # the official extract wins when it arrives


# ---------- download and cache ----------


def test_documents_are_downloaded_once_and_their_text_cached(tmp_path):
    calls = []

    def fake(request):
        calls.append(request.url.params["idDocumento"])
        return httpx.Response(200, content=text_pdf(CALL_TEXT * 3))

    http = httpx.Client(base_url="https://bdns.test/api", transport=httpx.MockTransport(fake))
    client = BdnsClient(http=http, cache_dir=tmp_path, min_interval=0, sleep=lambda s: None)

    first = client.document_text(1536110)
    second = client.document_text(1536110)

    assert first == second and first.startswith("CONVOCATORIA")
    assert calls == ["1536110"]  # the second time comes from the cache
    assert (tmp_path / "doc-1536110.json").exists()
    assert not list(tmp_path.glob("*.pdf"))  # the PDF itself is not kept


# ---------- filling grants-db ----------


class FakeConn:
    def __init__(self, pending):
        self.pending, self.saved = pending, {}

    def execute(self, sql, params=None):
        if sql.lstrip().startswith("UPDATE"):
            self.saved[params[1]] = params[0]
        return type("Cursor", (), {"fetchall": lambda _self: list(self.pending)})()


class FakeSource:
    def __init__(self, texts, failing=()):
        self.texts, self.failing, self.asked = texts, failing, []

    def document_text(self, document_id):
        self.asked.append(document_id)
        if document_id in self.failing:
            raise BdnsError("HTTP 503")
        return self.texts.get(document_id)


def test_fill_tries_the_next_pdf_and_records_grants_without_text():
    conn = FakeConn([
        ("100", {"documentos": [doc(1, "Texto en castellano de la convocatoria"), doc(2, "Bases de la convocatoria")]}),
        ("200", {"documentos": [doc(3, "Texto en castellano de la convocatoria")]}),
        ("300", {"documentos": [doc(4, "Anexo I")]}),
    ])  # fmt: skip
    source = FakeSource({2: "Texto de las bases"})  # doc 1 is a scanned PDF; doc 3 too

    assert fill_pdf_texts(conn, source) == 1
    assert conn.saved == {"100": "Texto de las bases", "200": None, "300": None}  # all marked as looked at
    assert source.asked == [1, 2, 3]  # the annex is never downloaded


def test_a_download_error_leaves_the_grant_for_the_next_run():
    conn = FakeConn([("100", {"documentos": [doc(1, "Texto en castellano de la convocatoria")]})])

    assert fill_pdf_texts(conn, FakeSource({}, failing={1})) == 0
    assert conn.saved == {}  # pdf_checked_at not set: tried again next time


def test_nul_characters_are_removed_before_saving():
    # PostgreSQL refuses NUL in text; one PDF of the 29 Nov load made the whole load fail.
    conn = FakeConn([("100", {"documentos": [doc(1, "Texto en castellano de la convocatoria")]})])
    assert fill_pdf_texts(conn, FakeSource({1: "Texto" + chr(0) + " de las bases"})) == 1
    assert conn.saved == {"100": "Texto de las bases"}
