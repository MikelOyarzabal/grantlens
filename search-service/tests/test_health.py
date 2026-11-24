from datetime import UTC, datetime

import pytest
from app.main import app
from app.routes import health
from fastapi.testclient import TestClient

client = TestClient(app)
LAST_OK = datetime(2026, 11, 17, 3, 58, tzinfo=UTC)


@pytest.fixture
def deps(monkeypatch):
    """Replace the real dependency checks so tests need no database or Qdrant."""

    def set_status(db: str, qdrant: str) -> None:
        monkeypatch.setattr(health, "check_grants_db", lambda: db)
        monkeypatch.setattr(health, "check_qdrant", lambda: qdrant)
        monkeypatch.setattr(health, "last_ingest_ok_at", lambda: LAST_OK)

    return set_status


def test_health_ok(deps):
    deps("ok", "ok")
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {
        "status": "ok",
        "service": "search-service",
        "checks": {"grants-db": "ok", "qdrant": "ok"},
        "last_ingest_ok_at": "2026-11-17T03:58:00Z",
    }


def test_health_returns_503_when_qdrant_is_down(deps):
    deps("ok", "error")
    res = client.get("/health")
    assert res.status_code == 503
    assert res.json()["status"] == "error"


def test_health_is_in_openapi():
    assert "/health" in client.get("/openapi.json").json()["paths"]
