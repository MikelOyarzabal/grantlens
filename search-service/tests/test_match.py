"""Tests for POST /internal/match (task 3.3): new grants only, minimum score, no closed ones."""

from datetime import UTC, datetime

import pytest
from app import db, search
from app.main import app
from app.routes import internal
from fastapi.testclient import TestClient

from tests.test_search import GRANTS, FakeEmbedder, qdrant  # noqa: F401  (qdrant is a fixture)

SINCE = "2026-11-20T00:00:00Z"


@pytest.fixture
def client(qdrant, monkeypatch):  # noqa: F811
    app.dependency_overrides[search.get_qdrant] = lambda: qdrant
    app.dependency_overrides[search.get_embedder] = FakeEmbedder
    app.dependency_overrides[db.get_conn] = lambda: None
    seen = {}

    def new_codes(conn, since):
        seen["since"] = since
        return seen.get("new", ["100", "200", "300", "500"])

    monkeypatch.setattr(db, "new_codes", new_codes)
    monkeypatch.setattr(db, "load_grants", lambda conn, codes: {c: GRANTS[c] for c in codes if c in GRANTS})
    monkeypatch.delenv("MATCH_MIN_SCORE", raising=False)
    yield TestClient(app), seen
    app.dependency_overrides.clear()


def match(client, **body):
    return client.post("/internal/match", json={"query_text": "becas erasmus", "since": SINCE, **body})


def test_only_new_grants_above_the_minimum_score_are_matched(client):
    http, seen = client
    res = match(http)
    assert res.status_code == 200
    body = res.json()
    # 100, 200 and 300 are about Erasmus (score > 0.55); 500 is half about companies (0.83 > 0.55
    # too); 400 and 600 are not new. The fake vectors: see test_search.CHUNKS.
    assert [m["bdns_code"] for m in body["matches"]] == ["100", "300", "200", "500"]
    assert body["min_score"] == internal.DEFAULT_MIN_SCORE
    assert seen["since"] == datetime(2026, 11, 20, tzinfo=UTC)
    assert set(body["matches"][0]) == {"bdns_code", "title", "issuing_body", "region", "deadline", "status", "score"}


def test_a_query_far_from_every_grant_matches_nothing(client):
    http, _ = client
    # "cultura" points away from every chunk: its best score is 0, below the minimum.
    assert match(http, query_text="cultura y ocio").json()["matches"] == []


def test_the_minimum_score_can_be_changed(client, monkeypatch):
    http, _ = client
    monkeypatch.setenv("MATCH_MIN_SCORE", "0.98")
    body = match(http).json()
    assert body["min_score"] == 0.98
    assert [m["bdns_code"] for m in body["matches"]] == ["100", "300"]  # 0.9986 and 0.9848; 200 is 0.9701


def test_filters_are_applied_like_the_search(client):
    http, _ = client
    body = match(http, filters={"region": "País Vasco"}).json()
    assert [m["bdns_code"] for m in body["matches"]] == ["100", "200", "500"]  # 200 is national


def test_nothing_new_means_no_search(client):
    http, seen = client
    seen["new"] = []
    assert match(http).json()["matches"] == []


def test_closed_grants_are_never_matched(client, monkeypatch):
    http, seen = client
    seen["new"] = ["100", "400"]  # 400 closed (deadline in 2020)
    closed = {**GRANTS["400"], "status": "closed"}
    monkeypatch.setattr(db, "load_grants", lambda conn, codes: {"100": GRANTS["100"], "400": closed})
    assert [m["bdns_code"] for m in match(http).json()["matches"]] == ["100"]


@pytest.mark.parametrize(
    "body",
    [
        {"query_text": "x", "since": SINCE},
        {"query_text": "becas"},
        {"query_text": "becas", "since": SINCE, "filters": {"region": "Marte"}},
    ],
)
def test_invalid_bodies_use_the_common_error_format(client, body):
    http, _ = client
    res = http.post("/internal/match", json=body)
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "VALIDATION_ERROR"


def test_new_codes_sql_uses_first_seen_and_indexed_times():
    sql = db.NEW_CODES_SQL
    assert "GREATEST(first_seen_at, COALESCE(indexed_at, first_seen_at)) > %s" in sql
    assert "status <> 'cancelled'" in sql
    assert "deadline >= current_date" in sql


def test_an_alert_reports_each_call_once(client, monkeypatch):
    # Task 4.6: 100 and 300 are the same call registered twice; only the better one is reported
    http, _ = client
    grouped = {c: {**g, "variant_key": "k" if c in ("100", "300") else None} for c, g in GRANTS.items()}
    monkeypatch.setattr(db, "load_grants", lambda conn, codes: {c: grouped[c] for c in codes if c in grouped})
    assert [m["bdns_code"] for m in match(http).json()["matches"]] == ["100", "200", "500"]
