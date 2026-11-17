from datetime import date
from typing import Annotated

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Path, Query
from qdrant_client import QdrantClient

from app import db, search
from app.models import ErrorResponse, GrantDetail, SearchResponse, SearchResult
from common.embeddings import Embedder
from common.models import BeneficiaryType, Region

router = APIRouter(prefix="/grants", tags=["grants"])


@router.get(
    "/search",
    summary="Semantic search of grants",
    description=(
        "Describe your situation in natural language and get the most relevant grants, best first. "
        "`region` also returns national grants ('España'), `beneficiary` also returns grants that do "
        "not specify their beneficiaries, and `deadline_after` also returns grants with no deadline date. "
        "Closed grants are left out unless `include_closed=true`; grants with no deadline date "
        "(status 'unknown') are always included. Cancelled grants are never returned."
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
    qdrant: QdrantClient = Depends(search.get_qdrant),
    embedder: Embedder = Depends(search.get_embedder),
    conn: psycopg.Connection = Depends(db.get_conn),
) -> SearchResponse:
    vector = embedder.encode([q])[0]
    filters = search.Filters(
        region=region,
        beneficiary=beneficiary,
        deadline_after=search.effective_deadline_after(deadline_after, include_closed, date.today()),
        exclude_codes=db.cancelled_codes(conn),
    )
    hits = search.search_chunks(qdrant, vector, filters, limit)
    grants = db.load_grants(conn, [hit.bdns_code for hit in hits])

    results = [
        SearchResult(
            **grants[hit.bdns_code],
            score=round(hit.score, 4),
            snippet=search.make_snippet(hit.chunk_text),
        )
        for hit in hits
        if hit.bdns_code in grants  # in Qdrant but not in grants-db: should not happen, skip it
    ]
    return SearchResponse(query=q, results=results)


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
    grant = db.load_grant_detail(conn, bdns_code)
    if grant is None:
        raise HTTPException(status_code=404, detail=f"Grant {bdns_code} not found")
    return GrantDetail(**grant)
