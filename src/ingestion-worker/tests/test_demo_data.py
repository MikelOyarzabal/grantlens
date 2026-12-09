"""Tests for the demo data command (task 4.4): the file round trip, choosing the grants of the
demo queries in Qdrant, and loading. In-memory Qdrant and a fake connection; no database."""

from contextlib import contextmanager
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest
from psycopg.types.json import Jsonb
from qdrant_client import QdrantClient
from worker import chunk_embed, demo_data

from tests.test_chunk_embed import FakeEmbedder, grant

ROW = {
    "bdns_code": "935404",
    "title": "Subvención a deportistas de alto interés municipal 2026",
    "issuing_body": "AYUNTAMIENTO DE CARTAGENA",
    "region": "Región de Murcia",
    "beneficiary_types": ["persona_fisica"],
    "budget_eur": Decimal("62000"),
    "max_amount_eur": None,
    "open_date": date(2026, 11, 3),
    "deadline": None,
    "deadline_text": "Diez días hábiles desde la publicación",
    "status": "unknown",
    "source_url": "https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/935404",
    "boe_id": None,
    "full_text": "Primero. Beneficiarios: deportistas empadronados en Cartagena…",
    "pdf_text": None,
    "pdf_checked_at": None,
    "text_source": "extract",
    "raw": {"codigoBDNS": "935404", "descripcion": "DEP BASES CONVOCATORIA"},
    "ai_summary": "- Qué es: Subvenciones para deportistas.",
    "ai_summary_model": "ollama:qwen3:8b",
    "ai_summary_at": datetime(2026, 11, 22, 18, 0, tzinfo=UTC),
    "ai_summary_status": "ok",
    "ai_summary_review": None,
    "first_seen_at": datetime(2026, 11, 3, 9, 30, tzinfo=UTC),
}


def test_the_file_keeps_every_column_with_its_type(tmp_path):
    path = tmp_path / "demo" / "grants.json.gz"
    exported = {c: demo_data._jsonable(v) for c, v in ROW.items()}
    demo_data.write_file(path, [exported], date(2026, 12, 15), "fake-model")

    data = demo_data.read_file(path)
    assert (data["open_on"], data["embedding_model"]) == ("2026-12-15", "fake-model")
    row = demo_data._row(data["grants"][0])
    assert set(row) == set(demo_data.COLUMNS)
    for column in demo_data.COLUMNS:
        if column == "raw":
            assert isinstance(row["raw"], Jsonb) and row["raw"].obj == ROW["raw"]
        elif column == "budget_eur":
            assert row[column] == 62000
        else:
            assert row[column] == ROW[column], column


def test_an_unknown_file_format_is_refused(tmp_path):
    path = tmp_path / "grants.json.gz"
    demo_data.write_file(path, [], date(2026, 12, 15), "fake-model")
    import gzip
    import json

    with gzip.open(path, "wt", encoding="utf-8") as f:
        json.dump({"format": 99, "grants": []}, f)
    with pytest.raises(ValueError, match="format"):
        demo_data.read_file(path)


def test_the_demo_queries_only_choose_grants_still_open_that_day():
    qdrant = QdrantClient(":memory:")
    chunk_embed.index_grants(
        [
            grant(bdns_code="1", deadline=date(2026, 12, 20)),
            grant(bdns_code="2", deadline=None),  # no deadline date: kept
            grant(bdns_code="3", deadline=date(2026, 12, 1)),  # closed on the demo day
        ],
        qdrant,
        FakeEmbedder(),
    )
    codes = demo_data.query_matches(qdrant, FakeEmbedder(), date(2026, 12, 15))
    assert sorted(codes) == ["1", "2"]  # each once, although every query finds them


def test_the_upsert_writes_every_column_and_forces_a_new_index():
    sql = demo_data.UPSERT_SQL
    assert all(f"%({c})s" in sql for c in demo_data.COLUMNS)
    assert "ON CONFLICT (bdns_code) DO UPDATE" in sql
    assert sql.count("text_hash = NULL") == 1 and "NULL, now())" in sql  # new and existing grants


class FakeConn:
    def __init__(self):
        self.executed: list[tuple[str, dict]] = []

    def execute(self, sql, params=None):
        self.executed.append((sql, params))

    @contextmanager
    def transaction(self):
        yield


def test_load_upserts_the_grants_then_refreshes_statuses_and_indexes(tmp_path, monkeypatch):
    path = tmp_path / "grants.json.gz"
    demo_data.write_file(path, [{c: demo_data._jsonable(v) for c, v in ROW.items()}], date(2026, 12, 15), "fake-model")
    steps = []
    monkeypatch.setattr(demo_data, "refresh_statuses", lambda conn: steps.append("statuses"))
    monkeypatch.setattr(demo_data.chunk_embed, "run", lambda conn, qdrant, embedder: steps.append("index"))

    conn = FakeConn()
    assert demo_data.load(conn, None, FakeEmbedder(), path) == 1
    ((sql, params),) = conn.executed
    assert sql == demo_data.UPSERT_SQL and params["bdns_code"] == "935404"
    assert params["first_seen_at"] == ROW["first_seen_at"]  # alerts: not "new" again
    assert steps == ["statuses", "index"]  # the status follows today's date, then Qdrant


def test_demo_queries_include_the_search_of_every_interest():
    from worker.demo_data import DEMO_QUERIES

    from common.interests import INTERESTS

    for interest in INTERESTS.values():  # "Convocatorias para ti" must work with the demo data
        assert interest.query in DEMO_QUERIES
        assert all(q in DEMO_QUERIES for q in interest.by_beneficiary.values())
        assert interest.young is None or interest.young in DEMO_QUERIES
    assert len(DEMO_QUERIES) == len(set(DEMO_QUERIES))


def test_demo_queries_start_with_the_searches_of_the_demo_script():
    from worker.demo_data import DEMO_QUERIES, SCRIPT_QUERIES

    assert len(SCRIPT_QUERIES) == 5
    assert DEMO_QUERIES[: len(SCRIPT_QUERIES)] == SCRIPT_QUERIES  # their grants come first in the export


class RowsConn:
    """Answers the two queries of choose(): the available codes, then the rest in SQL order."""

    def __init__(self, available, ordered):
        self.results = [[(c,) for c in available], [(c,) for c in ordered]]
        self.sql: list[str] = []

    def execute(self, sql, params=None):
        self.sql.append(sql)
        rows = self.results.pop(0)
        return type("Result", (), {"fetchall": lambda self: rows})()


def test_choose_keeps_the_query_matches_first_then_fills_up_to_the_limit():
    conn = RowsConn(available=["1", "2", "3", "4"], ordered=["4", "2", "3", "1"])
    assert demo_data.choose(conn, ["9", "2"], date(2026, 12, 15), limit=3) == ["2", "4", "3"]  # 9: not available


def test_choose_puts_grants_without_a_summary_last():
    conn = RowsConn(available=[], ordered=[])
    demo_data.choose(conn, [], date(2026, 12, 15), limit=10)
    # Without IS TRUE, NULL (no summary yet) sorts first with DESC in PostgreSQL
    assert "(ai_summary_status = 'ok') IS TRUE DESC" in conn.sql[1]
    assert "(text_source IN ('extract', 'pdf')) IS TRUE DESC" in conn.sql[1]
