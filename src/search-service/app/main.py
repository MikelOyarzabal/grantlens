import logging
import os
import threading
import time
from contextlib import asynccontextmanager
from http import HTTPStatus

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from starlette.exceptions import HTTPException

from app import assistant as rag
from app import search
from app.graphql_api import router as graphql_router
from app.routes import assistant, grants, health, internal
from common.llm.provider import LLMError
from common.migrate import run_migrations

logging.basicConfig(level=logging.INFO)
log = logging.getLogger(__name__)


WARM_UP_ATTEMPTS = 12  # Ollama may still be starting: try for about 2 minutes
WARM_UP_WAIT = 10.0


def warm_up_llm(attempts: int = WARM_UP_ATTEMPTS, wait: float = WARM_UP_WAIT) -> bool:
    """Load the assistant's local model now (Ollama: ~10 s into the GPU), not on the first
    question. Runs in the background and never stops the service from starting."""
    try:
        llm = rag.get_llm()
    except LLMError as exc:
        log.warning("Assistant LLM not configured: %s", exc)
        return False
    if llm is None:
        return False
    for attempt in range(1, attempts + 1):
        try:
            started = time.monotonic()
            if not llm.warm_up():
                return False  # an API provider: nothing to load
            log.info("LLM %s loaded in %.1f s", llm.label, time.monotonic() - started)
            return True
        except LLMError as exc:
            if attempt == attempts:
                log.warning("LLM warm-up failed, the first question will load the model: %s", exc)
                return False
            time.sleep(wait)
    return False


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create or update the grants-db tables before serving requests.
    run_migrations(os.environ["GRANTS_DB_URL"])
    # Load the embedding model now (a few seconds), not on the first search.
    search.get_embedder().encode(["warm-up"])
    # Load the local LLM in the background: the service answers searches meanwhile.
    threading.Thread(target=warm_up_llm, name="llm-warm-up", daemon=True).start()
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
    {
        "name": "assistant",
        "description": "Questions about the requirements of one grant, answered from its official text.",
    },
    {
        "name": "internal",
        "description": "For other services only (users-service runs the alerts); not published by the gateway.",
    },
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
app.include_router(assistant.router)
# Read-only GraphQL over the same search and detail (optional task 4.7), not in the OpenAPI spec
app.include_router(graphql_router, include_in_schema=False)


# ---------- errors: { "error": { "code": ..., "message": ... } } in every service ----------


def error_response(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
    message = "; ".join(
        f"{'.'.join(str(p) for p in err['loc'][1:]) or err['loc'][0]}: {err['msg']}" for err in exc.errors()
    )
    return error_response(422, "VALIDATION_ERROR", message)


@app.exception_handler(UnicodeDecodeError)
async def not_utf8(request: Request, exc: UnicodeDecodeError) -> JSONResponse:
    # A JSON body that is not UTF-8 (e.g. Latin-1 from a Windows shell): Strawberry's GraphQL view
    # decodes it without catching the error. A client error, not a 500.
    return error_response(400, "VALIDATION_ERROR", "The request body must be UTF-8 encoded JSON")


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException) -> JSONResponse:
    code = getattr(exc, "code", None) or HTTPStatus(exc.status_code).name  # 404 -> NOT_FOUND
    return error_response(exc.status_code, code, str(exc.detail))


@app.exception_handler(Exception)
async def unexpected_error(request: Request, exc: Exception) -> JSONResponse:
    log.exception("Unexpected error in %s %s", request.method, request.url.path)
    return error_response(500, "INTERNAL_ERROR", "Unexpected error")
