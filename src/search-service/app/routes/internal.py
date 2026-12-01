"""Internal routes, only for other services inside the Docker network (the gateway does not
publish them). POST /internal/match runs an alert (task 3.3) and POST /internal/recommend the
recommendations of a profile ("Convocatorias para ti"), both for users-service."""

import os
from datetime import date

import psycopg
from fastapi import APIRouter, Depends
from qdrant_client import QdrantClient

from app import db, recommend, search
from app.models import (
    ErrorResponse,
    InterestQuery,
    Match,
    MatchRequest,
    MatchResponse,
    Recommendation,
    RecommendRequest,
    RecommendResponse,
)
from common.embeddings import Embedder

router = APIRouter(prefix="/internal", tags=["internal"])

# Minimum similarity for an alert match. Chosen with search_eval.py --calibrate (see
# docs/search-eval.md, "Minimum score for alerts"): nonsense queries stay below it, and the
# test queries keep their relevant grants.
DEFAULT_MIN_SCORE = 0.55


# Minimum similarity for a recommendation: the same as the alerts, for the same reason (the
# searches are descriptive, written by hand). Checked on three real profiles (PLAN.md, Progreso).
DEFAULT_RECOMMEND_MIN_SCORE = 0.55


def min_score() -> float:
    return float(os.environ.get("MATCH_MIN_SCORE", "").strip() or DEFAULT_MIN_SCORE)


def recommend_min_score() -> float:
    return float(os.environ.get("RECOMMEND_MIN_SCORE", "").strip() or DEFAULT_RECOMMEND_MIN_SCORE)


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


@router.post(
    "/recommend",
    name="recommend",
    summary="Grants for a profile",
    description=(
        "Each interest has a search written by hand; the profile chooses its variant (who applies, "
        "young or not) and the filters (region, who applies). Results are taken one of each interest "
        "in turn, at most `limit`, each with the interests that found it and a reason in Spanish. "
        "Without a region, only grants of the State. Closed and cancelled grants are left out, and so "
        "are results below the minimum score: an empty list means no clear recommendation. "
        "Called by users-service; not reachable through the gateway."
    ),
    response_model=RecommendResponse,
    responses={422: {"model": ErrorResponse, "description": "Invalid body"}},
)
def recommend_grants(  # sync on purpose, like /grants/search
    body: RecommendRequest,
    qdrant: QdrantClient = Depends(search.get_qdrant),
    embedder: Embedder = Depends(search.get_embedder),
    conn: psycopg.Connection = Depends(db.get_conn),
) -> RecommendResponse:
    threshold = recommend_min_score()
    interests = list(dict.fromkeys(body.interests))  # without repeats, in the order of the profile
    queries, hits = recommend.search_interests(
        qdrant,
        embedder,
        interests=interests,
        region=body.region,
        beneficiary=body.beneficiary,
        age_range=body.age_range,
        exclude_codes=db.cancelled_codes(conn),
        min_score=threshold,
    )
    grants = db.load_grants(conn, list({h.bdns_code for found in hits.values() for h in found}))
    hits = {i: [h for h in found if h.bdns_code in grants] for i, found in hits.items()}
    keys = {code: g.get("variant_key") for code, g in grants.items()}
    picks = recommend.take_in_turns(hits, keys, body.limit)
    others = db.variant_counts(conn, [k for p in picks if (k := keys[p.hit.bdns_code])], include_closed=False)
    return RecommendResponse(
        min_score=threshold,
        national_only=body.region is None,
        queries=[InterestQuery(interest=i, query=q) for i, q in queries.items()],
        recommendations=[
            Recommendation(
                **grants[p.hit.bdns_code],
                score=round(p.hit.score, 4),
                snippet=search.make_snippet(p.hit.chunk_text),
                variant_count=others.get(keys[p.hit.bdns_code], 0),
                interests=p.interests,
                reason=recommend.reason(p.interests, grants[p.hit.bdns_code]["region"], body.region),
            )
            for p in picks
        ],
    )
