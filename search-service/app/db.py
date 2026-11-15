"""grants-db access. One short-lived connection per request: simple, and enough for a prototype."""

import os
from collections.abc import Iterator

import psycopg
from psycopg.rows import dict_row


def get_conn() -> Iterator[psycopg.Connection]:
    """FastAPI dependency (tests replace it with a fake)."""
    with psycopg.connect(os.environ["GRANTS_DB_URL"], row_factory=dict_row) as conn:
        yield conn


GRANTS_BY_CODE_SQL = """
SELECT bdns_code, title, issuing_body, region, deadline, status,
       ai_summary IS NOT NULL AS has_summary
FROM grants
WHERE bdns_code = ANY(%s)
"""


def cancelled_codes(conn: psycopg.Connection) -> list[str]:
    """Grants the search must never return. A short list (a handful per month)."""
    rows = conn.execute("SELECT bdns_code FROM grants WHERE status = 'cancelled'").fetchall()
    return [row["bdns_code"] for row in rows]


def load_grants(conn: psycopg.Connection, codes: list[str]) -> dict[str, dict]:
    """Search metadata of the given grants, keyed by bdns_code (missing codes are left out)."""
    if not codes:
        return {}
    rows = conn.execute(GRANTS_BY_CODE_SQL, (codes,)).fetchall()
    return {row["bdns_code"]: row for row in rows}
