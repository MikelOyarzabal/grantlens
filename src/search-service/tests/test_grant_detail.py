"""Tests for GET /grants/{bdns_code} and for the shape of the OpenAPI spec."""

from datetime import UTC, date, datetime

import pytest
from app import assistant, db
from app.main import app
from fastapi.testclient import TestClient

GRANT = {
    "bdns_code": "939853",
    "title": "Becas de iniciación a la investigación",
    "issuing_body": "Universidad de Deusto",
    "region": "País Vasco",
    "beneficiary_types": ["persona_fisica"],
    "budget_eur": 30000.0,
    "open_date": date(2026, 11, 1),
    "deadline": date(2026, 11, 30),
    "deadline_text": None,
    "status": "open",
    "source_url": "https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/939853",
    "boe_id": None,
    "purpose": "Educación",
    "regulatory_bases": "Resolución de bases",
    "regulatory_bases_url": "https://example.org/bases.pdf",
    "application_url": None,
    "extract": "Primero. Beneficiarios...",
    "text_source": "extract",
    "ai_summary": None,
    "ai_summary_model": None,
    "ai_summary_at": None,
    "updated_at": datetime(2026, 11, 13, 19, 0, tzinfo=UTC),
}


@pytest.fixture
def client(monkeypatch):
    grants = {
        "939853": GRANT,
        "940328": {**GRANT, "bdns_code": "940328", "status": "cancelled"},
        "941000": {**GRANT, "bdns_code": "941000", "region": None},
    }
    app.dependency_overrides[db.get_conn] = lambda: None
    monkeypatch.setattr(db, "load_grant_detail", lambda conn, code: grants.get(code))
    variants = {"939853": [{"bdns_code": "939854", "title": "Becas (línea 2)", "deadline": None, "status": "unknown"}]}
    monkeypatch.setattr(db, "load_variants", lambda conn, code: variants.get(code, []))
    yield TestClient(app)
    app.dependency_overrides.clear()


def test_detail_returns_every_field(client):
    res = client.get("/grants/939853")
    assert res.status_code == 200
    body = res.json()
    assert body["title"] == GRANT["title"]
    assert body["deadline"] == "2026-11-30"
    assert body["ai_summary"] is None
    assert set(body) == set(GRANT) | {"variants", "assistant_enabled"}


@pytest.mark.parametrize(("llm", "enabled"), [(None, False), (object(), True)])
def test_detail_says_whether_the_assistant_is_enabled(client, monkeypatch, llm, enabled):
    # LLM_PROVIDER=none: the client shows "not available" before anyone types a question
    monkeypatch.setattr(assistant, "get_llm", lambda: llm)
    assert client.get("/grants/939853").json()["assistant_enabled"] is enabled


def test_detail_lists_the_other_grants_of_the_same_call(client):
    assert client.get("/grants/939853").json()["variants"] == [
        {"bdns_code": "939854", "title": "Becas (línea 2)", "deadline": None, "status": "unknown"}
    ]
    assert client.get("/grants/941000").json()["variants"] == []  # most grants have no group


def test_cancelled_grants_can_still_be_opened(client):
    assert client.get("/grants/940328").json()["status"] == "cancelled"


def test_grant_with_unknown_community_has_null_region(client):
    res = client.get("/grants/941000")
    assert res.status_code == 200
    assert res.json()["region"] is None


def test_unknown_code_gives_404_in_the_common_format(client):
    res = client.get("/grants/123")
    assert res.status_code == 404
    assert res.json() == {"error": {"code": "NOT_FOUND", "message": "Grant 123 not found"}}


def test_code_must_be_numeric(client):
    res = client.get("/grants/abc")
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "VALIDATION_ERROR"


def test_empty_strings_from_the_bdns_become_null():
    class FakeConn:
        def execute(self, sql, params):
            row = {**GRANT, "application_url": "", "deadline_text": ""}
            return type("Cursor", (), {"fetchone": lambda _self: row})()

    detail = db.load_grant_detail(FakeConn(), "939853")
    assert detail["application_url"] is None and detail["deadline_text"] is None


def test_unexpected_errors_use_the_common_format(monkeypatch):
    def broken(conn, code):
        raise RuntimeError("database exploded")

    app.dependency_overrides[db.get_conn] = lambda: None
    monkeypatch.setattr(db, "load_grant_detail", broken)
    try:
        res = TestClient(app, raise_server_exceptions=False).get("/grants/939853")
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 500
    assert res.json() == {"error": {"code": "INTERNAL_ERROR", "message": "Unexpected error"}}


# ---------- OpenAPI ----------


@pytest.fixture(scope="module")
def spec():
    return TestClient(app).get("/openapi.json").json()


def test_operation_ids_are_short(spec):
    ids = {op["operationId"] for path in spec["paths"].values() for op in path.values()}
    assert ids == {"search_grants", "get_grant", "health", "match", "recommend", "chat"}


def test_every_error_response_uses_the_common_format(spec):
    for path, operations in spec["paths"].items():
        for method, op in operations.items():
            for status, response in op["responses"].items():
                if status.startswith(("4", "5")) and path != "/health":
                    ref = response["content"]["application/json"]["schema"]["$ref"]
                    assert ref.endswith("/ErrorResponse"), (method, path, status)


def test_fastapi_default_validation_schemas_are_not_used(spec):
    assert "HTTPValidationError" not in spec["components"]["schemas"]


def test_tags_have_descriptions(spec):
    assert {t["name"] for t in spec["tags"]} == {"grants", "health", "internal", "assistant"}
