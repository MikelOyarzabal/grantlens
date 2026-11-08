import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routes import health

client = TestClient(app)


@pytest.fixture
def deps(monkeypatch):
    """Replace the real dependency checks so tests need no database or Qdrant."""

    def set_status(db: str, qdrant: str) -> None:
        monkeypatch.setattr(health, "check_grants_db", lambda: db)
        monkeypatch.setattr(health, "check_qdrant", lambda: qdrant)

    return set_status


def test_health_ok(deps):
    deps("ok", "ok")
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {
        "status": "ok",
        "service": "search-service",
        "checks": {"grants-db": "ok", "qdrant": "ok"},
    }


def test_health_returns_503_when_qdrant_is_down(deps):
    deps("ok", "error")
    res = client.get("/health")
    assert res.status_code == 503
    assert res.json()["status"] == "error"


def test_health_is_in_openapi():
    assert "/health" in client.get("/openapi.json").json()["paths"]
