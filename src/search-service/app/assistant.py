"""Assistant "¿Cumplo los requisitos?" (task 3.5): retrieval-augmented answers about ONE grant.

The question is embedded with the same model as the grant chunks, and Qdrant returns the most
similar chunks of that grant only (filter grant_id = bdns_code). Those fragments, numbered, are
the only text the LLM gets (common/llm/prompts.py, ANSWER_SYSTEM): it must answer from them,
say "La convocatoria no lo especifica." when they do not have the answer, and never decide
whether the person is eligible. The fragments go back to the client, so the user can check them.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

from qdrant_client import QdrantClient
from qdrant_client import models as qm

from app.search import COLLECTION
from common.llm.provider import LLMConfigError, LLMProvider, provider_from_env

# ~4,800 characters of the grant: enough context, and still a short prompt for an 8B model with an
# 8K context. With 4, a grant's age limit was left out (940115, see docs/assistant-eval.md).
FRAGMENTS = 6
DISCLAIMER = "Orientación, no asesoramiento legal. Consulta siempre la convocatoria oficial."


@dataclass
class Fragment:
    number: int  # [1], [2]... as cited in the answer
    chunk_index: int  # position in the grant's text
    text: str
    score: float


def retrieve(qdrant: QdrantClient, vector: list[float], bdns_code: str, limit: int = FRAGMENTS) -> list[Fragment]:
    """The chunks of this grant most similar to the question, best first, and always its first
    chunk: it starts with the header written by chunk_embed.py (title, region, who it is for,
    deadline), which answers many questions even when its words are not those of the question."""
    only_this = qm.Filter(must=[qm.FieldCondition(key="grant_id", match=qm.MatchValue(value=bdns_code))])
    result = qdrant.query_points(
        COLLECTION, query=vector, query_filter=only_this, limit=limit, with_payload=["chunk_text", "chunk_index"]
    )
    points = list(result.points)
    if points and all(p.payload.get("chunk_index") != 0 for p in points):
        first = qdrant.query_points(
            COLLECTION,
            query=vector,
            query_filter=qm.Filter(
                must=[*only_this.must, qm.FieldCondition(key="chunk_index", match=qm.MatchValue(value=0))]
            ),
            limit=1,
            with_payload=["chunk_text", "chunk_index"],
        ).points
        points = points[: limit - 1] + first
    return [
        Fragment(
            number=i, chunk_index=p.payload.get("chunk_index", 0), text=p.payload["chunk_text"], score=round(p.score, 4)
        )
        for i, p in enumerate(points, 1)
    ]


@lru_cache
def get_llm() -> LLMProvider | None:
    """FastAPI dependency: the LLM of LLM_PROVIDER (None if not set). Replaced in tests."""
    return provider_from_env()


def llm_enabled() -> bool:
    """Whether an LLM is configured (LLM_PROVIDER is not "none" and has its API key, if it needs
    one). It does not call the LLM: a configured one can still be down (ASSISTANT_UNAVAILABLE)."""
    try:
        return get_llm() is not None
    except LLMConfigError:
        return False
