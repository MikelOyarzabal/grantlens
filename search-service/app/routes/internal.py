"""Internal routes, only for other services inside the Docker network (the gateway does not
publish them). POST /internal/match runs an alert (task 3.3) for users-service."""

import os
from datetime import date

import psycopg
from fastapi import APIRouter, Depends
from qdrant_client import QdrantClient

from app import db, search
from app.models import ErrorResponse, Match, MatchRequest, MatchResponse
from common.embeddings import Embedder

router = APIRouter(prefix="/internal", tags=["internal"])

# Minimum similarity for an alert match. Chosen with search_eval.py --calibrate (see
# docs/search-eval.md, "Minimum score for alerts"): nonsense queries stay below it, and the
# test queries keep their relevant grants.
DEFAULT_MIN_SCORE = 0.55


def min_score() -> float:
    return float(os.environ.get("MATCH_MIN_SCORE", "").strip() or DEFAULT_MIN_SCORE)


@router.post(
    "/match",
    summary="New grants for an alert",
    description=(
        "Runs the search of an alert (`query_text` + `filters`) among the grants first loaded, or "
        "whose text changed, after `since`. Closed and cancelled grants are left out, and so are "
        "matches below the minimum score. Called by users-service; not reachable through the gateway."
    ),
    response_model=MatchResponse,
    responses={422: {"model": ErrorResponse, "description": "Invalid body"}},
)
def match(  # sync on purpose, like /grants/search
    body: MatchRequest,
    qdrant: QdrantClient = Depends(search.get_qdrant),
    embedder: Embedder = Depends(search.get_embedder),
    conn: psycopg.Connection = Depends(db.get_conn),
) -> MatchResponse:
    threshold = min_score()
    candidates = db.new_codes(conn, body.since)
    if not candidates:
        return MatchResponse(min_score=threshold, matches=[])

    filters = search.Filters(
        region=body.filters.region,
        beneficiary=body.filters.beneficiary,
        deadline_after=date.today(),  # also checked in SQL; keeps Qdrant consistent
        only_codes=candidates,
    )
    vector = embedder.encode([body.query_text])[0]
    # Twice as many: near-identical grants count once (task 4.6), so an alert does not report the
    # same call several times.
    hits = [h for h in search.search_chunks(qdrant, vector, filters, body.limit * 2) if h.score >= threshold]
    grants = db.load_grants(conn, [h.bdns_code for h in hits])
    hits = search.collapse_variants(hits, {code: g.get("variant_key") for code, g in grants.items()})[: body.limit]
    matches = [
        Match(
            bdns_code=h.bdns_code,
            title=grants[h.bdns_code]["title"],
            issuing_body=grants[h.bdns_code]["issuing_body"],
            region=grants[h.bdns_code]["region"],
            deadline=grants[h.bdns_code]["deadline"],
            status=grants[h.bdns_code]["status"],
            score=round(h.score, 4),
        )
        for h in hits
        if h.bdns_code in grants and grants[h.bdns_code]["status"] in ("open", "unknown")
    ]
    return MatchResponse(min_score=threshold, matches=matches)
