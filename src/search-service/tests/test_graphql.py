"""Tests for the read-only GraphQL endpoint (task 4.7).

The acceptance test: for the 10 test queries of scripts/search_eval.py (with their filters), GraphQL
and REST return the same results in the same order. Same fakes as tests/test_search.py (in-memory
Qdrant, fake embedder, fake database); the same comparison on the real data is done in Docker with
scripts/compare_graphql.py (docs/graphql.md)."""

import importlib.util
from pathlib import Path

import pytest
from app import db, rewrite, search
from app.graphql_api import _enum_name
from app.main import app
from fastapi.testclient import TestClient

from tests.test_grant_detail import GRANT
from tests.test_search import GRANTS, FakeEmbedder, qdrant  # noqa: F401  (qdrant is a fixture)

_spec = importlib.util.spec_from_file_location(
    "search_eval", Path(__file__).resolve().parent.parent / "scripts" / "search_eval.py"
)
search_eval = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(search_eval)

SEARCH = """
query ($q: String!, $region: Region, $beneficiary: BeneficiaryType, $includeClosed: Boolean! = false,
       $limit: Int! = 10, $approximate: Boolean! = false) {
  searchGrants(q: $q, region: $region, beneficiary: $beneficiary, includeClosed: $includeClosed,
               limit: $limit, approximate: $approximate) {
    query minScore approximate approximateAvailable rewrittenQuery
    results { bdnsCode title issuingBody region deadline status score snippet hasSummary variantCount }
  }
}"""

DETAIL = """
query ($code: String!) {
  grant(bdnsCode: $code) {
    bdnsCode title issuingBody region beneficiaryTypes budgetEur openDate deadline deadlineText status
    sourceUrl boeId purpose regulatoryBases regulatoryBasesUrl applicationUrl extract textSource
    aiSummary aiSummaryModel aiSummaryAt updatedAt assistantEnabled variants { bdnsCode title deadline status }
  }
}"""


@pytest.fixture
def http(qdrant, monkeypatch):  # noqa: F811
    app.dependency_overrides[search.get_qdrant] = lambda: qdrant
    app.dependency_overrides[search.get_embedder] = FakeEmbedder
    app.dependency_overrides[db.get_conn] = lambda: None
    app.dependency_overrides[rewrite.get_query_rewriter] = lambda: rewrite.Rewriter(None)
    # 100 and 300 are the same call, so the grouping of near-identical grants is compared too
    grouped = {c: {**g, "variant_key": "k" if c in ("100", "300") else None} for c, g in GRANTS.items()}
    monkeypatch.setattr(db, "cancelled_codes", lambda conn: [])
    monkeypatch.setattr(db, "load_grants", lambda conn, codes: {c: grouped[c] for c in codes if c in grouped})
    monkeypatch.setattr(db, "variant_counts", lambda conn, keys, include_closed: {"k": 1} if keys else {})
    yield TestClient(app)
    app.dependency_overrides.clear()


def graphql(http, query, **variables):
    res = http.post("/graphql", json={"query": query, "variables": variables})
    assert res.status_code == 200
    return res.json()


def camel(name: str) -> str:
    first, *rest = name.split("_")
    return first + "".join(part.title() for part in rest)


def rest_as_graphql(body: dict) -> dict:
    """A REST search response with GraphQL's field names (bdns_code -> bdnsCode)."""
    return {
        camel(k): ([{camel(f): v for f, v in r.items()} for r in val] if k == "results" else val)
        for k, val in body.items()
    }


CASES = [(query, params, extra) for _, query, params, _ in search_eval.QUERIES for extra in ({}, {"approximate": True})]
CASES += [
    ("becas erasmus", {}, {"include_closed": True, "limit": 3}),
    ("Erasmus en Bilbao", {"region": "País Vasco"}, {}),
]


@pytest.mark.parametrize(("q", "params", "extra"), CASES)
def test_graphql_and_rest_give_the_same_results_in_the_same_order(http, q, params, extra):
    rest_params = {"q": q, **params, **{k: str(v).lower() if isinstance(v, bool) else v for k, v in extra.items()}}
    rest_body = http.get("/grants/search", params=rest_params).json()

    variables = {"q": q, **{camel(k): v for k, v in extra.items()}}
    if "region" in params:
        variables["region"] = _enum_name(params["region"])
    if "beneficiary" in params:
        variables["beneficiary"] = _enum_name(params["beneficiary"])
    answer = graphql(http, SEARCH, **variables)
    assert "errors" not in answer
    assert answer["data"]["searchGrants"] == rest_as_graphql(rest_body)


def test_the_cases_cover_results_and_the_grouping(http):
    # The equivalence above is not vacuous: some cases have results, and one has a grouped call
    answer = graphql(http, SEARCH, q="becas erasmus")["data"]["searchGrants"]
    assert [r["bdnsCode"] for r in answer["results"]][:2] == ["100", "200"]  # 300 grouped with 100
    assert answer["results"][0]["variantCount"] == 1


def test_grant_detail_is_the_same_as_rest(http, monkeypatch):
    monkeypatch.setattr(db, "load_grant_detail", lambda conn, code: GRANT if code == "939853" else None)
    variants = [{"bdns_code": "939854", "title": "Becas (línea 2)", "deadline": None, "status": "unknown"}]
    monkeypatch.setattr(db, "load_variants", lambda conn, code: variants)
    rest_body = http.get("/grants/939853").json()
    answer = graphql(http, DETAIL, code="939853")["data"]["grant"]
    expected = {camel(k): v for k, v in rest_body.items()}
    expected["variants"] = [{camel(k): v for k, v in x.items()} for x in rest_body["variants"]]
    # DateTime: GraphQL keeps the isoformat of Python, REST the one of Pydantic (Z or +00:00)
    for key in ("aiSummaryAt", "updatedAt"):
        assert (answer[key] or "").replace("+00:00", "Z") == (expected[key] or "").replace("+00:00", "Z")
        answer[key] = expected[key]
    assert answer == expected


def test_an_unknown_grant_is_null(http, monkeypatch):
    monkeypatch.setattr(db, "load_grant_detail", lambda conn, code: None)
    assert graphql(http, DETAIL, code="123") == {"data": {"grant": None}}


@pytest.mark.parametrize(
    ("query", "variables", "message"),
    [
        (SEARCH, {"q": "x"}, "q: must have between 2 and 500"),
        (SEARCH, {"q": "becas", "limit": 51}, "limit: must be between 1 and 50"),
        (DETAIL, {"code": "abc"}, "bdnsCode: must be a BDNS code"),
    ],
)
def test_invalid_arguments_are_validation_errors(http, query, variables, message):
    answer = graphql(http, query, **variables)
    assert message in answer["errors"][0]["message"]
    assert answer["errors"][0]["extensions"]["code"] == "VALIDATION_ERROR"


def test_an_unknown_region_is_refused_by_the_schema(http):
    answer = graphql(http, SEARCH, q="becas", region="BILBAO")
    assert answer["data"] is None and "Region" in answer["errors"][0]["message"]


def test_there_are_no_mutations_nor_batched_queries(http):
    assert "errors" in graphql(http, 'mutation { searchGrants(q: "becas") { query } }')
    batch = [{"query": '{ grant(bdnsCode: "1") { title } }'}] * 2
    assert http.post("/graphql", json=batch).status_code == 400


def test_graphiql_and_introspection_work(http):
    assert "__schema" in graphql(http, "{ __schema { queryType { name } } }")["data"]
    page = http.get("/graphql", headers={"Accept": "text/html"}, follow_redirects=False)
    assert (page.status_code, page.headers["location"]) == (302, "/graphiql/")  # local page, no CDN


def test_region_names_in_graphql():
    assert _enum_name("País Vasco") == "PAIS_VASCO"
    assert _enum_name("Castilla-La Mancha") == "CASTILLA_LA_MANCHA"
    assert _enum_name("España") == "ESPANA"


@pytest.mark.parametrize("content_type", ["application/json", "application/json; charset=utf-8"])
def test_a_body_that_is_not_utf8_is_a_validation_error(http, content_type):
    # "música" in Latin-1 (0xFA), as a Windows shell may send it: 400, not 500
    body = '{"query": "{ searchGrants(q: \\"m\xfasica\\") { minScore } }"}'.encode("latin-1")
    res = http.post("/graphql", content=body, headers={"content-type": content_type})
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "VALIDATION_ERROR"
    assert "UTF-8" in res.json()["error"]["message"]
