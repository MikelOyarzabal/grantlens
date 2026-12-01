"""Semantic search: query text -> embedding -> Qdrant (with filters) -> best chunk per grant.

The collection is written by ingestion-worker/worker/chunk_embed.py: one point per text chunk,
with payload grant_id, chunk_text, region, beneficiary_types and deadline (UTC timestamp).

Filters are inclusive on purpose, so that a filter never hides a grant that may apply:
- region: that community AND national grants ('España'), which apply everywhere.
- beneficiary: that type AND grants whose beneficiaries the BDNS does not specify.
- deadline_after: deadline on or after that day AND grants with no deadline date
  (the BDNS often gives the deadline only as text, e.g. "15 días hábiles...").

Always excluded: cancelled grants (their codes come from grants-db, status 'cancelled'), and,
unless include_closed, closed ones (deadline before today; done as deadline_after = today).
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time
from functools import lru_cache

from qdrant_client import QdrantClient
from qdrant_client import models as qm

from common.embeddings import Embedder, SentenceTransformerEmbedder
from common.models import NATIONAL

COLLECTION = "grant_chunks"
UNSPECIFIED_BENEFICIARY = "sin_especificar"
SNIPPET_LENGTH = 300


@dataclass
class Filters:
    region: str | None = None
    beneficiary: str | None = None
    deadline_after: date | None = None
    exclude_codes: list[str] = field(default_factory=list)  # bdns_codes never to return
    only_codes: list[str] | None = None  # if set, search only among these (alerts: the new grants)


@dataclass
class Hit:
    """The best matching chunk of one grant."""

    bdns_code: str
    score: float
    chunk_text: str


# ---------- dependencies (created once, replaced in tests) ----------


@lru_cache
def get_qdrant() -> QdrantClient:
    return QdrantClient(url=os.environ["QDRANT_URL"])


@lru_cache
def get_embedder() -> Embedder:
    # Must be the same model the ingestion worker used (EMBEDDING_MODEL), or vectors won't match.
    return SentenceTransformerEmbedder()


# ---------- search ----------


def _timestamp(day: date) -> int:
    # Same convention as chunk_embed.py: midnight UTC of that day.
    return int(datetime.combine(day, time(), tzinfo=UTC).timestamp())


def build_filter(filters: Filters) -> qm.Filter | None:
    must: list[qm.Condition] = []
    if filters.region:
        must.append(qm.FieldCondition(key="region", match=qm.MatchAny(any=[filters.region, NATIONAL])))
    if filters.beneficiary:
        must.append(
            qm.FieldCondition(
                key="beneficiary_types",
                match=qm.MatchAny(any=[filters.beneficiary, UNSPECIFIED_BENEFICIARY]),
            )
        )
    if filters.deadline_after:
        must.append(
            qm.Filter(
                should=[
                    qm.FieldCondition(key="deadline", range=qm.Range(gte=_timestamp(filters.deadline_after))),
                    qm.IsNullCondition(is_null=qm.PayloadField(key="deadline")),
                ]
            )
        )
    if filters.only_codes is not None:
        must.append(qm.FieldCondition(key="grant_id", match=qm.MatchAny(any=filters.only_codes)))
    must_not: list[qm.Condition] = []
    if filters.exclude_codes:
        must_not.append(qm.FieldCondition(key="grant_id", match=qm.MatchAny(any=filters.exclude_codes)))
    return qm.Filter(must=must, must_not=must_not) if must or must_not else None


def effective_deadline_after(deadline_after: date | None, include_closed: bool, today: date) -> date | None:
    """Hiding closed grants is the same as asking for a deadline from today on."""
    if include_closed:
        return deadline_after
    return max(deadline_after, today) if deadline_after else today


def search_chunks(qdrant: QdrantClient, vector: list[float], filters: Filters, limit: int) -> list[Hit]:
    """Best `limit` grants for the vector, one hit each (a grant has several chunks)."""
    result = qdrant.query_points_groups(
        COLLECTION,
        group_by="grant_id",  # Qdrant groups the chunks by grant and keeps the best one
        query=vector,
        query_filter=build_filter(filters),
        limit=limit,
        group_size=1,
        with_payload=["chunk_text"],
    )
    hits = [
        Hit(bdns_code=str(group.id), score=group.hits[0].score, chunk_text=group.hits[0].payload["chunk_text"])
        for group in result.groups
    ]
    # Grants with the same text tie on the score, and Qdrant does not keep the order of a tie from
    # one call to the next. Ties go by BDNS code, so the same search always gives the same order
    # (REST and GraphQL, and the evaluation in docs/search-eval.md).
    return sorted(hits, key=lambda h: (-h.score, h.bdns_code))


def collapse_variants(hits: list[Hit], keys: dict[str, str | None]) -> list[Hit]:
    """Keep only the best hit of each group of near-identical grants (task 4.6). Hits come best
    first, so the first of each group is kept. A grant without a group key is never collapsed."""
    seen: set[str] = set()
    kept = []
    for hit in hits:
        key = keys.get(hit.bdns_code)
        if key is not None:
            if key in seen:
                continue
            seen.add(key)
        kept.append(hit)
    return kept


def make_snippet(text: str, length: int = SNIPPET_LENGTH) -> str:
    """The chunk on one line, cut at a word boundary."""
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= length:
        return text
    cut = text.rfind(" ", 0, length)
    return text[: cut if cut > 0 else length] + "…"
