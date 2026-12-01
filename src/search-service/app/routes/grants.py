import os
from datetime import date
from typing import Annotated

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Path, Query
from qdrant_client import QdrantClient

from app import assistant, db, rewrite, search
from app.models import ErrorResponse, GrantDetail, SearchResponse, SearchResult
from common.embeddings import Embedder
from common.models import BeneficiaryType, Region

router = APIRouter(prefix="/grants", tags=["grants"])

# Minimum similarity of the BEST result for a search to count as answered (task 4.2). Chosen with
# search_eval.py --calibrate (docs/search-eval.md, "Minimum score for the search"): halfway between
# the lowest real query ("Quiero montar mi propio negocio", 0.498) and the highest off-topic query
# below it (0.443). Lower than the alerts' 0.55: short, first-person queries score low.
DEFAULT_MIN_SCORE = 0.47


def min_score() -> float:
    return float(os.environ.get("SEARCH_MIN_SCORE", "").strip() or DEFAULT_MIN_SCORE)


@router.get(
    "/search",
    summary="Semantic search of grants",
    description=(
        "Describe your situation in natural language and get the most relevant grants, best first. "
        "`region` also returns national grants ('España'), `beneficiary` also returns grants that do "
        "not specify their beneficiaries, and `deadline_after` also returns grants with no deadline date. "
        "Closed grants are left out unless `include_closed=true`; grants with no deadline date "
        "(status 'unknown') are always included. Cancelled grants are never returned.\n\n"
        "**Minimum score.** Semantic search always finds the closest grants, even for a query no "
        "grant answers. If even the best result scores below the minimum (`min_score`, "
        "`SEARCH_MIN_SCORE`), `results` is empty and `approximate_available` says whether there are "
        "weaker results; ask again with `approximate=true` to get them, with `approximate: true` in "
        "the answer. When the best result reaches the minimum, all results are returned as usual.\n\n"
        "**Query rewriting** (only when `QUERY_REWRITE=true`; off by default, evaluated and not adopted). If the best "
        "result scores below 0.60, the LLM rewrites the query in the words of an official call and the "
        "search runs again; the rewritten search is used only if its best result scores higher, and "
        "`rewritten_query` then says what was searched. Searches that already work never call the LLM. "
        "If the LLM does not answer within 3 s, the original query is used. `rewrite=false` turns it off.\n\n"
        "**Near-identical grants.** Grants of the same issuing body with the same official text and a title "
        "that starts the same (the same call registered several times) appear once, the best scoring; "
        "`variant_count` says how many others there are, and the detail lists them in `variants`."
    ),
    response_model=SearchResponse,
    responses={422: {"model": ErrorResponse, "description": "Invalid query parameters"}},
)
def search_grants(  # sync on purpose: FastAPI runs it in a thread, and embedding is CPU-bound
    q: Annotated[str, Query(min_length=2, max_length=500, description="What you are looking for")],
    region: Annotated[Region | None, Query(description="Autonomous community")] = None,
    beneficiary: Annotated[BeneficiaryType | None, Query(description="Who applies")] = None,
    deadline_after: Annotated[date | None, Query(description="Deadline on or after this day (YYYY-MM-DD)")] = None,
    include_closed: Annotated[bool, Query(description="Also return grants whose deadline has passed")] = False,
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
    approximate: Annotated[
        bool, Query(description="Return the results even if none reaches the minimum score")
    ] = False,
    rewrite_query: Annotated[
        bool, Query(alias="rewrite", description="Let the LLM rewrite a weak query (when rewriting is on)")
    ] = True,
    qdrant: QdrantClient = Depends(search.get_qdrant),
    embedder: Embedder = Depends(search.get_embedder),
    conn: psycopg.Connection = Depends(db.get_conn),
    rewriter: rewrite.Rewriter = Depends(rewrite.get_query_rewriter),
) -> SearchResponse:
    return run_search(
        q,
        region=region,
        beneficiary=beneficiary,
        deadline_after=deadline_after,
        include_closed=include_closed,
        limit=limit,
        approximate=approximate,
        rewrite_query=rewrite_query,
        qdrant=qdrant,
        embedder=embedder,
        conn=conn,
        rewriter=rewriter,
    )


def run_search(
    q: str,
    *,
    region: str | None,
    beneficiary: str | None,
    deadline_after: date | None,
    include_closed: bool,
    limit: int,
    approximate: bool,
    rewrite_query: bool,
    qdrant: QdrantClient,
    embedder: Embedder,
    conn: psycopg.Connection,
    rewriter: rewrite.Rewriter,
) -> SearchResponse:
    """The search of GET /grants/search, shared with GraphQL (searchGrants), so that both always
    give the same results: filters, minimum score, near-identical grants and rewriting."""
    vector = embedder.encode([q])[0]
    filters = search.Filters(
        region=region,
        beneficiary=beneficiary,
        deadline_after=search.effective_deadline_after(deadline_after, include_closed, date.today()),
        exclude_codes=db.cancelled_codes(conn),
    )
    # Twice as many as needed: near-identical grants are collapsed into one result (task 4.6).
    fetch = min(limit * 2, 100)
    hits = search.search_chunks(qdrant, vector, filters, fetch)

    # Task 3.6: a weak search is tried again with the query in the words of an official call.
    rewritten_query = None
    if rewrite_query and (not hits or hits[0].score < rewrite.rewrite_below()):
        if better_query := rewriter.rewrite(q):
            better = search.search_chunks(qdrant, embedder.encode([better_query])[0], filters, fetch)
            if better and (not hits or better[0].score > hits[0].score):
                hits, rewritten_query = better, better_query

    minimum = min_score()
    unclear = bool(hits) and hits[0].score < minimum  # hits come best first
    if unclear and not approximate:
        return SearchResponse(
            query=q, results=[], min_score=minimum, approximate_available=True, rewritten_query=rewritten_query
        )
    grants = db.load_grants(conn, [hit.bdns_code for hit in hits])
    hits = [hit for hit in hits if hit.bdns_code in grants]  # in Qdrant but not in grants-db: skip
    keys = {code: grant.get("variant_key") for code, grant in grants.items()}
    hits = search.collapse_variants(hits, keys)[:limit]
    others = db.variant_counts(conn, [k for hit in hits if (k := keys[hit.bdns_code])], include_closed)

    results = [
        SearchResult(
            **grants[hit.bdns_code],
            score=round(hit.score, 4),
            snippet=search.make_snippet(hit.chunk_text),
            variant_count=others.get(keys[hit.bdns_code], 0),
        )
        for hit in hits
    ]
    return SearchResponse(
        query=q, results=results, min_score=minimum, approximate=unclear, rewritten_query=rewritten_query
    )


# Declared after /search, so that "search" is never taken for a bdns_code.
@router.get(
    "/{bdns_code}",
    summary="Detail of one grant",
    description=(
        "All the data of a grant, including the official extract and the AI summary (null until "
        "it is generated). Cancelled grants are returned too, with status 'cancelled', so a "
        "saved grant can still be opened."
    ),
    response_model=GrantDetail,
    responses={
        404: {"model": ErrorResponse, "description": "No grant with that code"},
        422: {"model": ErrorResponse, "description": "The code is not a BDNS code"},
    },
)
def get_grant(
    bdns_code: Annotated[str, Path(pattern=r"^\d{1,10}$", description="BDNS code", examples=["939853"])],
    conn: psycopg.Connection = Depends(db.get_conn),
) -> GrantDetail:
    grant = load_detail(conn, bdns_code)
    if grant is None:
        raise HTTPException(status_code=404, detail=f"Grant {bdns_code} not found")
    return grant


def load_detail(conn: psycopg.Connection, bdns_code: str) -> GrantDetail | None:
    """The detail of GET /grants/{bdns_code}, shared with GraphQL (grant)."""
    grant = db.load_grant_detail(conn, bdns_code)
    if grant is None:
        return None
    return GrantDetail(**grant, assistant_enabled=assistant.llm_enabled(), variants=db.load_variants(conn, bdns_code))
