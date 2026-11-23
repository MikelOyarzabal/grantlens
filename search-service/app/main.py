import logging
import os
from contextlib import asynccontextmanager
from http import HTTPStatus

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from starlette.exceptions import HTTPException

from app import search
from app.routes import grants, health, internal
from common.migrate import run_migrations

logging.basicConfig(level=logging.INFO)
log = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create or update the grants-db tables before serving requests.
    run_migrations(os.environ["GRANTS_DB_URL"])
    # Load the embedding model now (a few seconds), not on the first search.
    search.get_embedder().encode(["warm-up"])
    yield


DESCRIPTION = """
Semantic search over Spanish public grants (ayudas, becas y subvenciones).

Data comes from the BDNS (Base de Datos Nacional de Subvenciones) and is refreshed every night by
the ingestion worker. Only competitive calls (concurrencia competitiva) are loaded.

This service is internal: clients reach it through the gateway under `/api/grants/...`.

Every error has the same format in all GrantLens services:
`{ "error": { "code": "NOT_FOUND", "message": "..." } }`.
"""

TAGS = [
    {"name": "grants", "description": "Search grants and read their details."},
    {"name": "health", "description": "Service status, used by the gateway's `/api/health`."},
    {"name": "internal", "description": "For other services only (users-service runs the alerts); not published by the gateway."},
]


def operation_id(route: APIRoute) -> str:
    # "search_grants" instead of FastAPI's default "search_grants_grants_search_get".
    return route.name


app = FastAPI(
    title="GrantLens search-service",
    version="0.1.0",
    description=DESCRIPTION,
    openapi_tags=TAGS,
    generate_unique_id_function=operation_id,
    lifespan=lifespan,
)

app.include_router(grants.router)
app.include_router(health.router)
app.include_router(internal.router)


# ---------- errors: { "error": { "code": ..., "message": ... } } in every service ----------


def error_response(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
    message = "; ".join(
        f"{'.'.join(str(p) for p in err['loc'][1:]) or err['loc'][0]}: {err['msg']}" for err in exc.errors()
    )
    return error_response(422, "VALIDATION_ERROR", message)


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException) -> JSONResponse:
    code = HTTPStatus(exc.status_code).name  # 404 -> NOT_FOUND
    return error_response(exc.status_code, code, str(exc.detail))


@app.exception_handler(Exception)
async def unexpected_error(request: Request, exc: Exception) -> JSONResponse:
    log.exception("Unexpected error in %s %s", request.method, request.url.path)
    return error_response(500, "INTERNAL_ERROR", "Unexpected error")
