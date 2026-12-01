"""Tests for chunking, embedding text and Qdrant re-indexing.

Qdrant runs in memory (QdrantClient(":memory:")) and the embedder is a fake one,
so no server, model download or database is needed."""

import hashlib
from datetime import UTC, date, datetime
from itertools import pairwise

import pytest
from qdrant_client import QdrantClient
from qdrant_client import models as qm
from worker.chunk_embed import (
    COLLECTION,
    GrantToIndex,
    build_text,
    index_grants,
    split_into_chunks,
)


class FakeEmbedder:
    """Deterministic 8-dimensional vectors; records every text it embeds."""

    model_name = "fake-model"
    dimension = 8

    def __init__(self):
        self.calls: list[list[str]] = []

    def encode(self, texts):
        self.calls.append(texts)
        vectors = []
        for text in texts:
            digest = hashlib.sha256(text.encode()).digest()
            vectors.append([b / 255 + 0.01 for b in digest[:8]])
        return vectors


def grant(**overrides):
    base = dict(
        bdns_code="939853",
        title="Becas de iniciación a la investigación 2026-2027",
        region="La Rioja",
        beneficiary_types=["persona_fisica"],
        deadline=None,
        deadline_text="15 días naturales desde la publicación del extracto",
        full_text=None,
        issuing_body="UNIVERSIDAD DE LA RIOJA",
        purpose="Educación",
        regulatory_bases="Bases reguladoras de las becas de iniciación a la investigación",
        start_text="Desde el día siguiente a la publicación",
    )
    return GrantToIndex(**{**base, **overrides})


def points_of(qdrant, code):
    points, _ = qdrant.scroll(
        COLLECTION,
        scroll_filter=qm.Filter(must=[qm.FieldCondition(key="grant_id", match=qm.MatchValue(value=code))]),
        limit=100,
        with_payload=True,
    )
    return sorted(points, key=lambda p: p.payload["chunk_index"])


@pytest.fixture
def qdrant():
    return QdrantClient(":memory:")


# ---------- text ----------


def test_fields_text_when_there_is_no_extract():
    text, source = build_text(grant())

    assert source == "fields"
    assert text.splitlines()[0] == "Becas de iniciación a la investigación 2026-2027"
    for expected in [
        "Ámbito: La Rioja",
        "Dirigida a: personas físicas",
        "Plazo: 15 días naturales",
        "Finalidad: Educación",
        "Convoca: UNIVERSIDAD DE LA RIOJA",
        "Bases reguladoras: Bases reguladoras de las becas",
    ]:
        assert expected in text


def test_extract_text_when_there_is_one():
    text, source = build_text(
        grant(full_text="Primero. Beneficiarios. Alumnos universitarios...", deadline=date(2026, 11, 30))
    )

    assert source == "extract"
    assert "Plazo: hasta el 30/11/2026" in text
    assert text.endswith("Primero. Beneficiarios. Alumnos universitarios...")
    assert "Finalidad:" not in text  # structured fields only when there is no extract


# ---------- chunks ----------


def test_short_text_is_one_chunk():
    assert split_into_chunks("Becas para estudiantes") == ["Becas para estudiantes"]


def test_long_text_is_split_with_overlap_and_whole_words():
    words = [f"palabra{i:04d}" for i in range(400)]  # ~4,800 characters
    chunks = split_into_chunks(" ".join(words))

    assert len(chunks) > 5
    assert all(len(c) <= 800 for c in chunks)
    assert all(c.split()[0] in words and c.split()[-1] in words for c in chunks)  # no cut words
    for previous, current in pairwise(chunks):
        assert current.split()[0] in previous.split()  # consecutive chunks overlap
    assert chunks[0].startswith("palabra0000") and chunks[-1].endswith("palabra0399")


# ---------- Qdrant indexing ----------


def test_indexes_chunks_with_payload(qdrant):
    embedder = FakeEmbedder()
    results = index_grants([grant(deadline=date(2026, 11, 30))], qdrant, embedder)

    assert [(r.bdns_code, r.text_source) for r in results] == [("939853", "fields")]
    points = points_of(qdrant, "939853")
    assert len(points) == results[0].chunks
    assert points[0].payload["region"] == "La Rioja"
    assert points[0].payload["beneficiary_types"] == ["persona_fisica"]
    assert points[0].payload["deadline"] == datetime(2026, 11, 30, tzinfo=UTC).timestamp()
    assert points[0].payload["chunk_text"].startswith("Becas de iniciación")


def test_unchanged_text_is_not_embedded_again(qdrant):
    embedder = FakeEmbedder()
    first = index_grants([grant()], qdrant, embedder)

    second = index_grants([grant(text_hash=first[0].text_hash)], qdrant, embedder)

    assert second == []
    assert len(embedder.calls) == 1


def test_grant_is_reindexed_when_the_extract_arrives(qdrant):
    embedder = FakeEmbedder()
    first = index_grants([grant()], qdrant, embedder)
    old_ids = {p.id for p in points_of(qdrant, "939853")}
    assert first[0].text_source == "fields" and first[0].chunks == 1

    # Days later the BDNS adds the official extract, which is much longer.
    extract = " ".join(["Primero. Beneficiarios. Podrán participar los alumnos universitarios."] * 40)
    second = index_grants([grant(full_text=extract, text_hash=first[0].text_hash)], qdrant, embedder)

    assert second[0].text_source == "extract"
    assert second[0].text_hash != first[0].text_hash
    points = points_of(qdrant, "939853")
    assert len(points) == second[0].chunks > 1
    assert all("Primero. Beneficiarios" in p.payload["chunk_text"] for p in points[1:])
    assert not any("Finalidad: Educación" in p.payload["chunk_text"] for p in points)  # old text gone

    # Then the extract gets shorter again: leftover chunks from the long version must disappear.
    third = index_grants([grant(full_text="Primero. Beneficiarios.", text_hash=second[0].text_hash)], qdrant, embedder)
    assert len(points_of(qdrant, "939853")) == third[0].chunks == 1
    assert old_ids == {p.id for p in points_of(qdrant, "939853")}  # same id for chunk 0


def test_other_grants_are_not_touched(qdrant):
    embedder = FakeEmbedder()
    index_grants([grant(), grant(bdns_code="111111", title="Ayudas al alquiler")], qdrant, embedder)

    index_grants([grant(full_text="Nuevo extracto")], qdrant, embedder)

    assert len(points_of(qdrant, "111111")) == 1
