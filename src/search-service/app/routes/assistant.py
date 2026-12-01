"""POST /assistant/chat (task 3.5). The gateway publishes it as /api/assistant/chat, only for
logged-in users and with its own rate limit (an LLM answer is expensive)."""

import json
import logging
from collections.abc import Iterator
from typing import Annotated

import psycopg
from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from qdrant_client import QdrantClient

from app import assistant, db, search
from app.errors import ApiError
from app.models import AssistantRequest, AssistantResponse, ErrorResponse, FragmentOut
from common.embeddings import Embedder
from common.llm.provider import LLMConfigError, LLMError, LLMProvider, LLMUnavailable

log = logging.getLogger("search-service")
router = APIRouter(prefix="/assistant", tags=["assistant"])

UNAVAILABLE = "The assistant is not available right now, try again later"
DISABLED = "The assistant is turned off on this server: no LLM is configured (LLM_PROVIDER=none)"


def _llm() -> LLMProvider:
    """The configured LLM. Without one, ASSISTANT_DISABLED: it will not work until the server is
    configured, so the client says so instead of "try again later" (ASSISTANT_UNAVAILABLE)."""
    try:
        provider = assistant.get_llm()
    except LLMConfigError as exc:
        log.warning("Assistant: %s", exc)
        provider = None
    if provider is None:
        raise ApiError(503, "ASSISTANT_DISABLED", DISABLED)
    return provider


@router.post(
    "/chat",
    summary="Ask about the requirements of a grant",
    description=(
        "Answers a question about one grant using only the most relevant fragments of its official "
        "text (retrieval from Qdrant), which are returned too. The answer never says whether the "
        "person is eligible; when the text does not have the answer it starts with "
        '"La convocatoria no lo especifica.". Only for grants whose text is the official extract or '
        "the text of the call's PDF. With `stream=true` the answer is sent as it is written, as "
        "newline-delimited JSON: one `start` event (fragments, source_url, disclaimer), `delta` "
        "events with pieces of text, and a final `done` (or `error`)."
    ),
    response_model=AssistantResponse,
    responses={
        404: {"model": ErrorResponse, "description": "No grant with that BDNS code"},
        409: {"model": ErrorResponse, "description": "The grant has no official text to answer from (NO_TEXT)"},
        422: {"model": ErrorResponse, "description": "Invalid body"},
        503: {
            "model": ErrorResponse,
            "description": "No LLM configured (ASSISTANT_DISABLED) or the LLM does not answer (ASSISTANT_UNAVAILABLE)",
        },
    },
)
def chat(  # sync on purpose, like the search
    body: AssistantRequest,
    stream: Annotated[bool, Query(description="Send the answer as it is written (NDJSON)")] = False,
    qdrant: QdrantClient = Depends(search.get_qdrant),
    embedder: Embedder = Depends(search.get_embedder),
    conn: psycopg.Connection = Depends(db.get_conn),
):
    grant = db.load_assistant_grant(conn, body.bdns_code)
    if grant is None:
        raise ApiError(404, "NOT_FOUND", "No grant with that BDNS code")
    if grant["text_source"] not in ("extract", "pdf"):
        raise ApiError(409, "NO_TEXT", "This grant has no official text to answer from")
    llm = _llm()

    fragments = assistant.retrieve(qdrant, embedder.encode([body.question])[0], body.bdns_code)
    texts = [f.text for f in fragments]
    meta = {
        "fragments": [FragmentOut(**vars(f)).model_dump() for f in fragments],
        "source_url": grant["source_url"],
        "disclaimer": assistant.DISCLAIMER,
        "model": llm.label,
    }

    if not stream:
        try:
            answer = llm.answer(body.question, texts, grant["title"])
        except LLMUnavailable as exc:
            log.warning("Assistant: %s", exc)
            raise ApiError(503, "ASSISTANT_UNAVAILABLE", UNAVAILABLE) from exc
        except LLMError as exc:
            log.warning("Assistant: %s", exc)
            raise ApiError(503, "ASSISTANT_UNAVAILABLE", UNAVAILABLE) from exc
        return AssistantResponse(answer=answer, **meta)

    def events() -> Iterator[str]:
        yield json.dumps({"type": "start", **meta}, ensure_ascii=False) + "\n"
        parts: list[str] = []
        try:
            for piece in llm.stream_answer(body.question, texts, grant["title"]):
                parts.append(piece)
                yield json.dumps({"type": "delta", "text": piece}, ensure_ascii=False) + "\n"
        except LLMError as exc:  # also LLMUnavailable
            log.warning("Assistant: %s", exc)
            yield json.dumps({"type": "error", "code": "ASSISTANT_UNAVAILABLE", "message": UNAVAILABLE}) + "\n"
            return
        yield json.dumps({"type": "done", "answer": "".join(parts).strip()}, ensure_ascii=False) + "\n"

    # X-Accel-Buffering / no-cache: no proxy in between should hold the pieces back.
    return StreamingResponse(
        events(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
