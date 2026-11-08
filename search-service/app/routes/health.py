import logging
import os
from typing import Literal

import httpx
import psycopg
from fastapi import APIRouter, Response
from pydantic import BaseModel

log = logging.getLogger(__name__)

Status = Literal["ok", "error"]


class HealthResponse(BaseModel):
    status: Status
    service: str
    checks: dict[str, Status]


router = APIRouter(tags=["health"])


def check_grants_db() -> Status:
    try:
        with psycopg.connect(os.environ["GRANTS_DB_URL"], connect_timeout=2) as conn:
            conn.execute("SELECT 1")
        return "ok"
    except Exception:
        log.warning("grants-db health check failed", exc_info=True)
        return "error"


def check_qdrant() -> Status:
    try:
        res = httpx.get(f"{os.environ['QDRANT_URL']}/healthz", timeout=2)
        return "ok" if res.status_code == 200 else "error"
    except Exception:
        log.warning("Qdrant health check failed", exc_info=True)
        return "error"


@router.get(
    "/health",
    summary="Service health, including grants-db and Qdrant",
    response_model=HealthResponse,
    responses={503: {"model": HealthResponse, "description": "A dependency is down"}},
)
def health(response: Response) -> HealthResponse:
    checks: dict[str, Status] = {"grants-db": check_grants_db(), "qdrant": check_qdrant()}
    status: Status = "ok" if all(value == "ok" for value in checks.values()) else "error"
    if status == "error":
        response.status_code = 503
    return HealthResponse(status=status, service="search-service", checks=checks)
