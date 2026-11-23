"""Build the text of each grant, split it into chunks, embed them and store them in Qdrant.

Which text is embedded (text_source):
- 'extract': a short header + the official extract (grants.full_text), when there is one.
- 'pdf':     the same header + the text of the call's PDF (grants.pdf_text, task 1.9), when
             there is no extract but the PDF has text.
- 'fields':  the same header + structured fields from the BDNS record, when there is neither.
An extract that arrives later wins over the PDF text: the hash changes and the grant is re-indexed.

The header (title, region, beneficiaries, deadline) is part of the text on purpose: the
values used as Qdrant filters are then covered by text_hash, so any change re-indexes.

Re-indexing: text_hash = SHA-256(model + text). A grant is only embedded again when its
hash changes (e.g. the extract arrives days later); its old points are deleted first.

Index everything that changed:  python -m worker.chunk_embed
"""

from __future__ import annotations

import hashlib
import logging
import os
import uuid
from dataclasses import dataclass
from datetime import date, datetime, time, timezone

from qdrant_client import QdrantClient
from qdrant_client import models as qm

from common.embeddings import Embedder

log = logging.getLogger(__name__)

COLLECTION = "grant_chunks"
CHUNK_SIZE = 800
CHUNK_OVERLAP = 100
POINT_NAMESPACE = uuid.UUID("6f1c4c1e-8f2d-4a53-9a51-6a0b1c2d3e4f")  # fixed, for stable point ids

BENEFICIARY_LABELS = {
    "persona_fisica": "personas físicas",
    "asociacion": "asociaciones y entidades sin ánimo de lucro",
    "pyme_autonomo": "pymes y autónomos",
    "gran_empresa": "grandes empresas",
    "sin_especificar": "no especificado",
}


@dataclass
class GrantToIndex:
    """The columns of a grants row that chunk_embed needs."""

    bdns_code: str
    title: str
    region: str | None  # None: a local grant that could not be placed
    beneficiary_types: list[str]
    deadline: date | None
    deadline_text: str | None
    full_text: str | None
    issuing_body: str | None
    purpose: str | None  # raw->>'descripcionFinalidad'
    regulatory_bases: str | None  # raw->>'descripcionBasesReguladoras'
    start_text: str | None  # raw->>'textInicio'
    text_hash: str | None = None  # what is currently in Qdrant
    pdf_text: str | None = None  # text of the call's PDF, when there is no extract (task 1.9)


# ---------- text ----------


def build_text(grant: GrantToIndex) -> tuple[str, str]:
    """Return (text to embed, text_source)."""
    who = ", ".join(BENEFICIARY_LABELS.get(b, b) for b in grant.beneficiary_types) or "no especificado"
    if grant.deadline:
        deadline = f"hasta el {grant.deadline:%d/%m/%Y}"
    else:
        deadline = grant.deadline_text or "no especificado"
    lines = [
        grant.title,
        f"Ámbito: {grant.region or 'no especificado'}",
        f"Dirigida a: {who}",
        f"Plazo: {deadline}",
    ]

    if grant.full_text:
        return "\n".join(lines) + "\n\n" + grant.full_text, "extract"
    if grant.pdf_text:
        return "\n".join(lines) + "\n\n" + grant.pdf_text, "pdf"

    fields = [
        ("Finalidad", grant.purpose),
        ("Convoca", grant.issuing_body),
        ("Bases reguladoras", grant.regulatory_bases),
        ("Inicio del plazo", grant.start_text),
    ]
    lines += [f"{label}: {value}" for label, value in fields if value and value.strip()]
    return "\n".join(lines), "fields"


def text_hash(model_name: str, text: str) -> str:
    # The model is included so that changing EMBEDDING_MODEL re-indexes everything.
    return hashlib.sha256(f"{model_name}\n{text}".encode("utf-8")).hexdigest()


def split_into_chunks(text: str, size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> list[str]:
    """~`size`-character chunks that overlap by ~`overlap` characters, cut at whitespace."""
    text = text.strip()
    chunks: list[str] = []
    start = 0
    while start < len(text):
        end = min(start + size, len(text))
        if end < len(text):
            cut = text.rfind(" ", start + size // 2, end)  # avoid cutting a word in half
            end = cut if cut != -1 else end
        chunks.append(text[start:end].strip())
        if end >= len(text):
            break
        next_start = max(end - overlap, start + 1)
        space = text.find(" ", next_start, end)
        start = space + 1 if space != -1 else next_start
    return [c for c in chunks if c]


# ---------- Qdrant ----------


def ensure_collection(qdrant: QdrantClient, dimension: int) -> None:
    if qdrant.collection_exists(COLLECTION):
        size = qdrant.get_collection(COLLECTION).config.params.vectors.size
        if size != dimension:
            raise RuntimeError(
                f"Collection {COLLECTION} has vectors of size {size}, but the model gives {dimension}. "
                "Delete the collection to re-index with the new model."
            )
        return
    qdrant.create_collection(
        COLLECTION, vectors_config=qm.VectorParams(size=dimension, distance=qm.Distance.COSINE)
    )
    for field, schema in [
        ("grant_id", qm.PayloadSchemaType.KEYWORD),
        ("region", qm.PayloadSchemaType.KEYWORD),
        ("beneficiary_types", qm.PayloadSchemaType.KEYWORD),
        ("deadline", qm.PayloadSchemaType.INTEGER),
    ]:
        qdrant.create_payload_index(COLLECTION, field_name=field, field_schema=schema)


def _timestamp(day: date | None) -> int | None:
    return int(datetime.combine(day, time(), tzinfo=timezone.utc).timestamp()) if day else None


def point_id(bdns_code: str, chunk_index: int) -> str:
    return str(uuid.uuid5(POINT_NAMESPACE, f"{bdns_code}:{chunk_index}"))


def delete_grant_points(qdrant: QdrantClient, bdns_code: str) -> None:
    qdrant.delete(
        COLLECTION,
        points_selector=qm.FilterSelector(
            filter=qm.Filter(must=[qm.FieldCondition(key="grant_id", match=qm.MatchValue(value=bdns_code))])
        ),
    )


# ---------- indexing ----------


@dataclass
class IndexResult:
    bdns_code: str
    text_source: str
    text_hash: str
    chunks: int


def index_grants(
    grants: list[GrantToIndex], qdrant: QdrantClient, embedder: Embedder
) -> list[IndexResult]:
    """Embed every grant whose text changed. Returns what was (re)indexed."""
    ensure_collection(qdrant, embedder.dimension)
    results: list[IndexResult] = []

    for grant in grants:
        text, source = build_text(grant)
        new_hash = text_hash(embedder.model_name, text)
        if new_hash == grant.text_hash:
            continue  # already indexed with this exact text

        chunks = split_into_chunks(text)
        vectors = embedder.encode(chunks)
        payload = {
            "grant_id": grant.bdns_code,
            "region": grant.region,
            "deadline": _timestamp(grant.deadline),
            "beneficiary_types": grant.beneficiary_types,
        }
        delete_grant_points(qdrant, grant.bdns_code)  # the old text may have had more chunks
        qdrant.upsert(
            COLLECTION,
            points=[
                qm.PointStruct(
                    id=point_id(grant.bdns_code, i),
                    vector=vector,
                    payload={**payload, "chunk_index": i, "chunk_text": chunk},
                )
                for i, (chunk, vector) in enumerate(zip(chunks, vectors, strict=True))
            ],
        )
        results.append(IndexResult(grant.bdns_code, source, new_hash, len(chunks)))

    return results


# ---------- database ----------

SELECT_SQL = """
SELECT bdns_code, title, region, beneficiary_types, deadline, deadline_text, full_text,
       issuing_body, raw->>'descripcionFinalidad', raw->>'descripcionBasesReguladoras',
       raw->>'textInicio', text_hash, pdf_text
FROM grants
ORDER BY bdns_code
"""

UPDATE_SQL = """
UPDATE grants SET text_source = %(text_source)s, text_hash = %(text_hash)s, indexed_at = now()
WHERE bdns_code = %(bdns_code)s
"""


def load_grants(conn) -> list[GrantToIndex]:
    return [GrantToIndex(*row) for row in conn.execute(SELECT_SQL).fetchall()]


def save_results(conn, results: list[IndexResult]) -> None:
    with conn.transaction():
        for r in results:
            conn.execute(UPDATE_SQL, {"text_source": r.text_source, "text_hash": r.text_hash, "bdns_code": r.bdns_code})


def run(conn, qdrant: QdrantClient, embedder: Embedder) -> list[IndexResult]:
    grants = load_grants(conn)
    results = index_grants(grants, qdrant, embedder)
    # Qdrant first, then the hash: if something fails in between, the next run re-indexes.
    save_results(conn, results)
    log.info(
        "Indexed %s of %s grants (%s chunks)", len(results), len(grants), sum(r.chunks for r in results)
    )
    return results


def main() -> None:
    import psycopg

    from common.embeddings import SentenceTransformerEmbedder

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    qdrant = QdrantClient(url=os.environ["QDRANT_URL"])
    with psycopg.connect(os.environ["GRANTS_DB_URL"]) as conn:
        run(conn, qdrant, SentenceTransformerEmbedder())


if __name__ == "__main__":
    main()
