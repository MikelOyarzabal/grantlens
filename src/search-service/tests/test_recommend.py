"""Tests for the recommendations of a profile (POST /internal/recommend): one search per interest,
taken in turns, minimum score, and only grants of the State without a region."""

import pytest
from app import db, recommend, search
from app.main import app
from app.recommend import Interest, Pick, query_for, reason, take_in_turns
from app.routes import internal
from fastapi.testclient import TestClient

from tests.test_search import GRANTS, FakeEmbedder, qdrant  # noqa: F401  (qdrant is a fixture)


@pytest.fixture
def client(qdrant, monkeypatch):  # noqa: F811
    app.dependency_overrides[search.get_qdrant] = lambda: qdrant
    app.dependency_overrides[search.get_embedder] = FakeEmbedder
    app.dependency_overrides[db.get_conn] = lambda: None
    monkeypatch.setattr(db, "cancelled_codes", lambda conn: [])
    monkeypatch.setattr(db, "load_grants", lambda conn, codes: {c: GRANTS[c] for c in codes if c in GRANTS})
    monkeypatch.setattr(db, "variant_counts", lambda conn, keys, include_closed: {})
    monkeypatch.delenv("RECOMMEND_MIN_SCORE", raising=False)
    # The fake embedder knows three topics (see test_search.TOPICS): point two interests at them.
    monkeypatch.setitem(recommend.INTERESTS, "educacion", Interest("Educación y becas", "becas erasmus"))
    monkeypatch.setitem(recommend.INTERESTS, "emprender", Interest("Emprender", "ayudas a la empresa"))
    yield TestClient(app)
    app.dependency_overrides.clear()


def recommend_for(http, **profile):
    return http.post("/internal/recommend", json={"interests": ["educacion", "emprender"], **profile})


def hit(code: str, score: float = 0.9) -> search.Hit:
    return search.Hit(bdns_code=code, score=score, chunk_text=f"Texto {code}")


# ---------- the search of each interest ----------


def test_the_query_depends_on_who_applies_and_on_age():
    assert query_for("cultura", None, None) == recommend.INTERESTS["cultura"].query
    assert "asociaciones" in query_for("cultura", "asociacion", None)
    assert query_for("vivienda", "persona_fisica", "18_25") == recommend.INTERESTS["vivienda"].young
    assert query_for("vivienda", None, "51_65") == recommend.INTERESTS["vivienda"].query
    # "young" is for people: a young self-employed person who hires gets the companies' search.
    assert "contratación" in query_for("empleo", "pyme_autonomo", "18_25")
    assert "jóvenes" in query_for("empleo", "persona_fisica", "26_35")


def test_every_interest_has_a_label_and_a_query():
    assert len(recommend.INTERESTS) == 13
    assert set(recommend.INTERESTS) == set(recommend.InterestId.__args__)
    assert all(i.label and len(i.query) > 20 for i in recommend.INTERESTS.values())


# ---------- taking the results in turns ----------


def test_interests_take_turns_and_a_grant_found_twice_says_so():
    picks = take_in_turns({"educacion": [hit("1"), hit("2"), hit("3")], "emprender": [hit("1"), hit("4")]}, {}, limit=4)
    assert [p.hit.bdns_code for p in picks] == ["1", "4", "2", "3"]
    assert picks[0].interests == ["educacion", "emprender"]
    assert picks[1].interests == ["emprender"]


def test_near_identical_grants_are_taken_once():
    picks = take_in_turns({"educacion": [hit("1"), hit("2"), hit("3")]}, {"1": "k", "2": "k"}, limit=5)
    assert [p.hit.bdns_code for p in picks] == ["1", "3"]


def test_the_limit_is_kept():
    picks = take_in_turns({"educacion": [hit(str(n)) for n in range(10)]}, {}, limit=5)
    assert len(picks) == 5 and isinstance(picks[0], Pick)


def test_reason():
    assert reason(["cultura"], "España", "País Vasco") == "Por tu interés en Cultura · De ámbito estatal"
    assert reason(["cultura"], "País Vasco", "País Vasco") == "Por tu interés en Cultura · En País Vasco"
    assert reason(["educacion", "movilidad", "cultura"], None, None) == (
        "Por tu interés en Educación y becas, Estudiar en el extranjero y Cultura"
    )


# ---------- POST /internal/recommend ----------


def test_recommendations_of_a_profile(client):
    res = recommend_for(client, region="País Vasco", beneficiary="persona_fisica", age_range="18_25")
    assert res.status_code == 200
    body = res.json()
    # País Vasco + national; 400 is closed; 500 is the only one close enough to "empresa" (0.55).
    assert [r["bdns_code"] for r in body["recommendations"]] == ["100", "500", "200"]
    first, second = body["recommendations"][:2]
    assert first["interests"] == ["educacion"]
    assert first["reason"] == "Por tu interés en Educación y becas · En País Vasco"
    assert second["interests"] == ["educacion", "emprender"]
    assert body["recommendations"][2]["reason"].endswith("De ámbito estatal")
    assert body["national_only"] is False
    assert body["min_score"] == internal.DEFAULT_RECOMMEND_MIN_SCORE
    assert [q["interest"] for q in body["queries"]] == ["educacion", "emprender"]


def test_without_a_region_only_grants_of_the_state(client):
    body = recommend_for(client).json()
    assert [r["bdns_code"] for r in body["recommendations"]] == ["200"]
    assert body["national_only"] is True


def test_no_clear_recommendation_gives_an_empty_list(client):
    # "cultura" points away from every chunk (score 0).
    body = client.post("/internal/recommend", json={"interests": ["cultura"], "region": "País Vasco"}).json()
    assert body["recommendations"] == []


def test_the_limit_and_the_minimum_score_apply(client, monkeypatch):
    assert len(recommend_for(client, region="País Vasco", limit=1).json()["recommendations"]) == 1
    monkeypatch.setenv("RECOMMEND_MIN_SCORE", "0.99")
    assert [r["bdns_code"] for r in recommend_for(client, region="País Vasco").json()["recommendations"]] == ["100"]


@pytest.mark.parametrize(
    "body",
    [
        {"interests": []},
        {"interests": ["astrologia"]},
        {"interests": ["cultura"], "region": "Bilbao"},
        {"interests": ["cultura"], "age_range": "30"},
        {"interests": ["cultura"], "limit": 11},
    ],
)
def test_invalid_bodies_are_422(client, body):
    res = client.post("/internal/recommend", json=body)
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "VALIDATION_ERROR"
