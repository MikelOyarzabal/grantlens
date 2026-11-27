"""Tests for GET /grants/search with an in-memory Qdrant and a fake embedder (no model, no Docker)."""

from datetime import date

import pytest
from app import db, rewrite, search
from app.main import app
from app.search import Filters, build_filter, effective_deadline_after, make_snippet, search_chunks
from fastapi.testclient import TestClient
from qdrant_client import QdrantClient
from qdrant_client import models as qm

# Fixed dates far from today, so the tests keep working as time passes.
OPEN = date(2099, 12, 1)
CLOSED = date(2020, 10, 1)

# 3-dimensional "embeddings": each topic points in its own direction.
TOPICS = {"erasmus": [1.0, 0.0, 0.0], "empresa": [0.0, 1.0, 0.0], "cultura": [0.0, 0.0, 1.0]}

# (bdns_code, chunk_index, topic vector, region, beneficiary_types, deadline)
CHUNKS = [
    ("100", 0, [0.9, 0.1, 0.0], "País Vasco", ["persona_fisica"], OPEN),
    ("100", 1, [0.95, 0.05, 0.0], "País Vasco", ["persona_fisica"], OPEN),  # same grant
    ("200", 0, [0.8, 0.2, 0.0], "España", ["persona_fisica"], None),  # national, no deadline date
    ("300", 0, [0.85, 0.15, 0.0], "Cataluña", ["persona_fisica"], OPEN),
    ("400", 0, [0.7, 0.3, 0.0], "País Vasco", ["pyme_autonomo"], CLOSED),  # closed
    ("500", 0, [0.6, 0.4, 0.0], "País Vasco", ["sin_especificar"], OPEN),
    ("600", 0, [0.5, 0.5, 0.0], None, ["persona_fisica"], OPEN),  # local, community unknown
]

GRANTS = {
    code: {
        "bdns_code": code,
        "title": f"Convocatoria {code}",
        "issuing_body": "Organismo",
        "region": region,
        "deadline": deadline,
        "status": "open" if deadline else "unknown",
        "has_summary": code == "100",
    }
    for code, _, _, region, _, deadline in CHUNKS
}


class FakeEmbedder:
    model_name = "fake"
    dimension = 3

    def encode(self, texts: list[str]) -> list[list[float]]:
        return [next((v for word, v in TOPICS.items() if word in t.lower()), [0.0, 0.0, 1.0]) for t in texts]


@pytest.fixture
def qdrant() -> QdrantClient:
    client = QdrantClient(":memory:")
    client.create_collection(search.COLLECTION, vectors_config=qm.VectorParams(size=3, distance=qm.Distance.COSINE))
    client.upsert(
        search.COLLECTION,
        points=[
            qm.PointStruct(
                id=i,
                vector=vector,
                payload={
                    "grant_id": code,
                    "chunk_index": index,
                    "chunk_text": f"Texto {code}-{index}",
                    "region": region,
                    "beneficiary_types": beneficiaries,
                    "deadline": search._timestamp(deadline) if deadline else None,
                },
            )
            for i, (code, index, vector, region, beneficiaries, deadline) in enumerate(CHUNKS)
        ],
    )
    return client


@pytest.fixture
def client(qdrant, monkeypatch):
    app.dependency_overrides[search.get_qdrant] = lambda: qdrant
    app.dependency_overrides[search.get_embedder] = FakeEmbedder
    app.dependency_overrides[db.get_conn] = lambda: None
    app.dependency_overrides[rewrite.get_query_rewriter] = lambda: rewrite.Rewriter(None)  # see test_rewrite.py
    monkeypatch.setattr(db, "cancelled_codes", lambda conn: [])
    monkeypatch.setattr(db, "load_grants", lambda conn, codes: {c: GRANTS[c] for c in codes if c in GRANTS})
    yield TestClient(app)
    app.dependency_overrides.clear()


def codes(qdrant, **filters) -> list[str]:
    return [h.bdns_code for h in search_chunks(qdrant, TOPICS["erasmus"], Filters(**filters), limit=10)]


def test_one_result_per_grant_best_first(qdrant):
    hits = search_chunks(qdrant, TOPICS["erasmus"], Filters(), limit=10)
    assert [h.bdns_code for h in hits] == ["100", "300", "200", "400", "500", "600"]
    assert hits[0].chunk_text == "Texto 100-1"  # the better of its two chunks


def test_region_filter_includes_national_grants(qdrant):
    assert codes(qdrant, region="País Vasco") == ["100", "200", "400", "500"]
    assert "300" not in codes(qdrant, region="País Vasco")  # Cataluña


def test_grants_with_no_region_only_appear_without_a_region_filter(qdrant):
    assert "600" in codes(qdrant)
    assert all("600" not in codes(qdrant, region=r) for r in ["País Vasco", "España", "Cataluña"])


def test_beneficiary_filter_includes_unspecified(qdrant):
    assert codes(qdrant, beneficiary="pyme_autonomo") == ["400", "500"]


def test_deadline_filter_keeps_grants_without_a_deadline_date(qdrant):
    assert codes(qdrant, deadline_after=date(2026, 11, 15)) == ["100", "300", "200", "500", "600"]


def test_deadline_filter_includes_that_day(qdrant):
    assert "100" in codes(qdrant, deadline_after=OPEN)


def test_excluded_codes_are_never_returned(qdrant):
    assert codes(qdrant, exclude_codes=["100", "300"]) == ["200", "400", "500", "600"]


def test_closed_grants_are_hidden_unless_asked_for():
    today = date(2026, 11, 15)
    assert effective_deadline_after(None, include_closed=False, today=today) == today
    assert effective_deadline_after(date(2026, 1, 1), include_closed=False, today=today) == today
    assert effective_deadline_after(date(2027, 1, 1), include_closed=False, today=today) == date(2027, 1, 1)
    assert effective_deadline_after(None, include_closed=True, today=today) is None


def test_no_filters_means_no_qdrant_filter():
    assert build_filter(Filters()) is None


def test_snippet_is_one_line_and_cut_between_words():
    assert make_snippet("Becas\n\n  para   estudiar") == "Becas para estudiar"
    snippet = make_snippet("palabra " * 100, length=30)
    assert snippet == "palabra palabra palabra…"


def test_search_endpoint_returns_the_documented_format(client):
    res = client.get("/grants/search", params={"q": "Erasmus en Bilbao", "region": "País Vasco", "limit": 2})
    assert res.status_code == 200
    body = res.json()
    assert body["query"] == "Erasmus en Bilbao"
    assert body["results"][0] == {
        "bdns_code": "100",
        "title": "Convocatoria 100",
        "issuing_body": "Organismo",
        "region": "País Vasco",
        "deadline": "2099-12-01",
        "status": "open",
        "score": pytest.approx(0.9986, abs=1e-4),
        "snippet": "Texto 100-1",
        "has_summary": True,
        "variant_count": 0,
    }
    assert len(body["results"]) == 2


def test_grants_missing_in_the_database_are_skipped(client, monkeypatch):
    monkeypatch.setattr(db, "load_grants", lambda conn, codes: {"300": GRANTS["300"]})
    res = client.get("/grants/search", params={"q": "erasmus"})
    assert [r["bdns_code"] for r in res.json()["results"]] == ["300"]


def test_endpoint_hides_closed_grants_by_default(client):
    def found(**params):
        res = client.get("/grants/search", params={"q": "erasmus", **params})
        return [r["bdns_code"] for r in res.json()["results"]]

    assert found() == ["100", "300", "200", "500", "600"]  # 400 is closed; 200 has no deadline date and stays
    assert "400" in found(include_closed="true")


def test_endpoint_never_returns_cancelled_grants(client, monkeypatch):
    monkeypatch.setattr(db, "cancelled_codes", lambda conn: ["100"])
    res = client.get("/grants/search", params={"q": "erasmus", "include_closed": "true"})
    assert "100" not in [r["bdns_code"] for r in res.json()["results"]]


@pytest.mark.parametrize(
    "params",
    [{}, {"q": "x"}, {"q": "erasmus", "region": "Bilbao"}, {"q": "erasmus", "limit": 0}],
)
def test_invalid_parameters_use_the_common_error_format(client, params):
    res = client.get("/grants/search", params=params)
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "VALIDATION_ERROR"


def test_a_search_whose_best_result_is_below_the_minimum_is_unclear(client, monkeypatch):
    monkeypatch.setenv("SEARCH_MIN_SCORE", "0.9995")  # the best Erasmus hit scores 0.9986
    body = client.get("/grants/search", params={"q": "erasmus"}).json()
    assert body["results"] == []
    assert body["approximate_available"] is True and body["approximate"] is False
    assert body["min_score"] == 0.9995

    body = client.get("/grants/search", params={"q": "erasmus", "approximate": "true"}).json()
    assert [r["bdns_code"] for r in body["results"]][:2] == ["100", "300"]  # the same order
    assert body["approximate"] is True and body["approximate_available"] is False


def test_when_the_best_result_reaches_the_minimum_every_result_is_returned(client, monkeypatch):
    # The minimum only decides whether the search found something: the weaker results of a good
    # search stay, so the queries that already worked do not change.
    monkeypatch.setenv("SEARCH_MIN_SCORE", "0.99")
    body = client.get("/grants/search", params={"q": "erasmus"}).json()
    scores = [r["score"] for r in body["results"]]
    assert scores[0] >= 0.99 and min(scores) < 0.99
    assert body["approximate"] is False and body["approximate_available"] is False
    # approximate=true changes nothing for a clear search
    again = client.get("/grants/search", params={"q": "erasmus", "approximate": "true"}).json()
    assert again["results"] == body["results"] and again["approximate"] is False


def test_no_results_at_all_is_not_unclear(client, monkeypatch):
    monkeypatch.setattr(search, "search_chunks", lambda *args: [])
    body = client.get("/grants/search", params={"q": "erasmus"}).json()
    assert body["results"] == [] and body["approximate_available"] is False


def test_search_is_in_openapi(client):
    spec = client.get("/openapi.json").json()
    operation = spec["paths"]["/grants/search"]["get"]
    assert {p["name"] for p in operation["parameters"]} == {
        "q",
        "region",
        "beneficiary",
        "deadline_after",
        "include_closed",
        "limit",
        "approximate",
        "rewrite",
    }
    assert "ErrorResponse" in operation["responses"]["422"]["content"]["application/json"]["schema"]["$ref"]


# ---------- near-identical grants (task 4.6) ----------


def test_collapse_keeps_the_best_of_each_group_and_never_the_ungrouped():
    hits = [
        search.Hit(code, score, "t") for code, score in [("1", 0.9), ("2", 0.89), ("3", 0.8), ("4", 0.7), ("5", 0.6)]
    ]
    keys = {"1": "a", "2": "a", "3": None, "4": "a", "5": None}
    assert [h.bdns_code for h in search.collapse_variants(hits, keys)] == ["1", "3", "5"]


def test_the_search_shows_each_call_once_with_how_many_more(client, monkeypatch):
    # 100 and 300 are the same call: only 100 (the better) is listed, with 1 more
    grouped = {c: {**g, "variant_key": "k" if c in ("100", "300") else None} for c, g in GRANTS.items()}
    monkeypatch.setattr(db, "load_grants", lambda conn, codes: {c: grouped[c] for c in codes if c in grouped})
    seen = {}

    def counts(conn, keys, include_closed):
        seen.update(keys=keys, include_closed=include_closed)
        return {"k": 1}

    monkeypatch.setattr(db, "variant_counts", counts)
    body = client.get("/grants/search", params={"q": "erasmus", "limit": 3}).json()
    assert [r["bdns_code"] for r in body["results"]] == ["100", "200", "500"]  # 300 is not listed
    assert [r["variant_count"] for r in body["results"]] == [1, 0, 0]
    assert seen == {"keys": ["k"], "include_closed": False}
    assert "variant_key" not in body["results"][0]  # internal: not in the API


def test_ties_are_ordered_by_bdns_code(monkeypatch):
    # Two grants with the same text score the same; Qdrant may return them in either order
    class Group:
        def __init__(self, code, score):
            self.id = code
            self.hits = [type("H", (), {"score": score, "payload": {"chunk_text": "t"}})()]

    class FakeQdrant:
        def __init__(self, codes):
            self.codes = codes

        def query_points_groups(self, *args, **kwargs):
            return type("R", (), {"groups": [Group(c, s) for c, s in self.codes]})()

    for order in (
        [("935302", 0.72), ("935301", 0.72), ("900000", 0.9)],
        [("935301", 0.72), ("935302", 0.72), ("900000", 0.9)],
    ):
        assert [h.bdns_code for h in search_chunks(FakeQdrant(order), [0], Filters(), 3)] == [
            "900000",
            "935301",
            "935302",
        ]
