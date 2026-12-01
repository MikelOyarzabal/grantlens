"""Read-only GraphQL endpoint (optional task 4.7): POST/GET /graphql, published by the gateway as
/api/graphql.

An additional programmatic interface over the same data as the REST API. It has no logic of its
own: searchGrants calls the same function as GET /grants/search (routes.grants.run_search) and
grant the same as GET /grants/{bdns_code} (routes.grants.load_detail), so both interfaces always
give the same results, in the same order. There are no mutations.

Protections: at most 50 results per search (as in REST), queries at most 6 levels deep (the
schema has no cycles), no batched queries, and the gateway's rate limit (100 requests per minute per IP, as /api/grants).
"""

from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime
from enum import Enum
from typing import get_args

import strawberry
from fastapi import Depends, Request
from fastapi.responses import RedirectResponse
from graphql import GraphQLError
from starlette.concurrency import run_in_threadpool
from strawberry.extensions import QueryDepthLimiter
from strawberry.fastapi import BaseContext, GraphQLRouter

from app import db, rewrite, search
from app.routes import grants as rest
from common.models import BeneficiaryType as BeneficiaryValue
from common.models import Region as RegionValue

MAX_LIMIT = 50
MAX_DEPTH = 6


def _enum_name(value: str) -> str:
    """'País Vasco' -> 'PAIS_VASCO', 'Castilla-La Mancha' -> 'CASTILLA_LA_MANCHA'."""
    ascii_value = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9]+", "_", ascii_value).strip("_").upper()


# The same values as the REST parameters, as GraphQL enums (names without accents or spaces).
Region = strawberry.enum(
    Enum("Region", {_enum_name(v): v for v in get_args(RegionValue)}),
    description="Autonomous community, or ESPANA for national grants only (see /grants/search)",
)
BeneficiaryType = strawberry.enum(
    Enum("BeneficiaryType", {_enum_name(v): v for v in get_args(BeneficiaryValue)}),
    description="Who applies",
)


@strawberry.type(description="One grant in the results: its best matching fragment and its score")
class SearchResult:
    bdns_code: str
    title: str
    issuing_body: str | None
    region: str | None
    deadline: date | None
    status: str = strawberry.field(description="open, closed or unknown (no deadline date)")
    score: float = strawberry.field(description="Cosine similarity of the best matching fragment")
    snippet: str
    has_summary: bool
    variant_count: int = strawberry.field(
        description="Other near-identical grants of the same call, not listed (see grant.variants)"
    )


@strawberry.type(description="The answer of a search, as GET /api/grants/search")
class SearchResponse:
    query: str
    results: list[SearchResult]
    min_score: float = strawberry.field(description="Score the best result must reach")
    approximate: bool = strawberry.field(description="The results are below the minimum score")
    approximate_available: bool = strawberry.field(
        description="No result reached the minimum, but there are weaker ones: ask with approximate: true"
    )
    rewritten_query: str | None


@strawberry.type(description="Another grant of the same call")
class GrantVariant:
    bdns_code: str
    title: str
    deadline: date | None
    status: str


@strawberry.type(description="One grant with everything the detail view shows, as GET /api/grants/{bdns_code}")
class Grant:
    bdns_code: str
    title: str
    issuing_body: str | None
    region: str | None
    beneficiary_types: list[str]
    budget_eur: float | None
    open_date: date | None
    deadline: date | None
    deadline_text: str | None
    status: str = strawberry.field(description="open, closed, unknown or cancelled")
    source_url: str
    boe_id: str | None
    purpose: str | None
    regulatory_bases: str | None
    regulatory_bases_url: str | None
    application_url: str | None
    extract: str | None
    text_source: str | None
    ai_summary: str | None = strawberry.field(description="Plain-language summary written by an LLM")
    ai_summary_model: str | None
    ai_summary_at: datetime | None
    updated_at: datetime
    assistant_enabled: bool = strawberry.field(description="Whether this server has an LLM for the assistant")
    variants: list[GrantVariant]


class Context(BaseContext):
    def __init__(self, qdrant, embedder, conn, rewriter) -> None:
        super().__init__()
        self.qdrant, self.embedder, self.conn, self.rewriter = qdrant, embedder, conn, rewriter


def get_context(
    qdrant=Depends(search.get_qdrant),
    embedder=Depends(search.get_embedder),
    conn=Depends(db.get_conn),
    rewriter=Depends(rewrite.get_query_rewriter),
) -> Context:
    """The same FastAPI dependencies as the REST routes (and the same test overrides)."""
    return Context(qdrant, embedder, conn, rewriter)


def _validation_error(message: str) -> GraphQLError:
    return GraphQLError(message, extensions={"code": "VALIDATION_ERROR"})


@strawberry.type
class Query:
    @strawberry.field(description="Semantic search of grants, as GET /api/grants/search (same results)")
    async def search_grants(
        self,
        info: strawberry.Info[Context, None],
        q: str,
        region: Region | None = None,
        beneficiary: BeneficiaryType | None = None,
        deadline_after: date | None = None,
        include_closed: bool = False,
        limit: int = 10,
        approximate: bool = False,
    ) -> SearchResponse:
        if not 2 <= len(q) <= 500:
            raise _validation_error("q: must have between 2 and 500 characters")
        if not 1 <= limit <= MAX_LIMIT:
            raise _validation_error(f"limit: must be between 1 and {MAX_LIMIT}")
        ctx = info.context
        # Embedding the query is CPU work: run it outside the event loop, as FastAPI does for REST.
        answer = await run_in_threadpool(
            rest.run_search,
            q,
            region=region.value if region else None,
            beneficiary=beneficiary.value if beneficiary else None,
            deadline_after=deadline_after,
            include_closed=include_closed,
            limit=limit,
            approximate=approximate,
            rewrite_query=True,
            qdrant=ctx.qdrant,
            embedder=ctx.embedder,
            conn=ctx.conn,
            rewriter=ctx.rewriter,
        )
        return SearchResponse(
            query=answer.query,
            results=[SearchResult(**r.model_dump()) for r in answer.results],
            min_score=answer.min_score,
            approximate=answer.approximate,
            approximate_available=answer.approximate_available,
            rewritten_query=answer.rewritten_query,
        )

    @strawberry.field(
        description="One grant by its BDNS code, as GET /api/grants/{bdnsCode}; null if it does not exist"
    )
    async def grant(self, info: strawberry.Info[Context, None], bdns_code: str) -> Grant | None:
        if not re.fullmatch(r"\d{1,10}", bdns_code):
            raise _validation_error("bdnsCode: must be a BDNS code (digits only)")
        detail = await run_in_threadpool(rest.load_detail, info.context.conn, bdns_code)
        if detail is None:
            return None
        data = detail.model_dump()
        data["variants"] = [GrantVariant(**v) for v in data["variants"]]
        return Grant(**data)


# The schema has no cycles (the deepest query is searchGrants > results > field), so the depth
# limit is a safeguard for future changes, not something a client can reach today.
schema = strawberry.Schema(query=Query, extensions=[lambda: QueryDepthLimiter(max_depth=MAX_DEPTH)])


class Router(GraphQLRouter):
    """Opening /api/graphql in a browser goes to the GraphiQL page the gateway serves itself
    (client/public/graphiql/), instead of Strawberry's, which loads GraphiQL from a CDN."""

    async def render_graphql_ide(self, request: Request) -> RedirectResponse:
        return RedirectResponse("/graphiql/", status_code=302)


router = Router(schema, path="/graphql", context_getter=get_context, multipart_uploads_enabled=False)
