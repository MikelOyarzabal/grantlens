"""grants-db access. One short-lived connection per request: simple, and enough for a prototype."""

import os
from collections.abc import Iterator

import psycopg
from psycopg.rows import dict_row


def get_conn() -> Iterator[psycopg.Connection]:
    """FastAPI dependency (tests replace it with a fake)."""
    with psycopg.connect(os.environ["GRANTS_DB_URL"], row_factory=dict_row) as conn:
        yield conn


# The status column is refreshed by the nightly ingestion. It is computed again here from the
# deadline, so it is right even if the last ingestion was days ago.
STATUS_SQL = """CASE
    WHEN status = 'cancelled' THEN 'cancelled'
    WHEN deadline IS NULL THEN 'unknown'
    WHEN deadline < current_date THEN 'closed'
    ELSE 'open'
  END AS status"""

GRANTS_BY_CODE_SQL = f"""
SELECT bdns_code, title, issuing_body, region, deadline, {STATUS_SQL},
       ai_summary IS NOT NULL AS has_summary, variant_key
FROM grants
WHERE bdns_code = ANY(%s)
"""


def cancelled_codes(conn: psycopg.Connection) -> list[str]:
    """Grants the search must never return. A short list (a handful per month)."""
    rows = conn.execute("SELECT bdns_code FROM grants WHERE status = 'cancelled'").fetchall()
    return [row["bdns_code"] for row in rows]


# Grants an alert can report (task 3.3): first loaded, or with their indexed text changed, after
# `since` (see grants-db/migrations/008_alert_times.sql); neither cancelled nor closed.
NEW_CODES_SQL = """
SELECT bdns_code FROM grants
WHERE GREATEST(first_seen_at, COALESCE(indexed_at, first_seen_at)) > %s
  AND status <> 'cancelled'
  AND (deadline IS NULL OR deadline >= current_date)
"""


def new_codes(conn: psycopg.Connection, since) -> list[str]:
    return [row["bdns_code"] for row in conn.execute(NEW_CODES_SQL, (since,)).fetchall()]


def load_grants(conn: psycopg.Connection, codes: list[str]) -> dict[str, dict]:
    """Search metadata of the given grants, keyed by bdns_code (missing codes are left out)."""
    if not codes:
        return {}
    rows = conn.execute(GRANTS_BY_CODE_SQL, (codes,)).fetchall()
    return {row["bdns_code"]: row for row in rows}


GRANT_DETAIL_SQL = f"""
SELECT bdns_code, title, issuing_body, region, beneficiary_types, budget_eur::float AS budget_eur,
       open_date, deadline, deadline_text, {STATUS_SQL}, source_url, boe_id,
       raw->>'descripcionFinalidad' AS purpose,
       raw->>'descripcionBasesReguladoras' AS regulatory_bases,
       raw->>'urlBasesReguladoras' AS regulatory_bases_url,
       raw->>'sedeElectronica' AS application_url,
       full_text AS extract, text_source,
       ai_summary, ai_summary_model, ai_summary_at, updated_at
FROM grants
WHERE bdns_code = %s
"""


def load_grant_detail(conn: psycopg.Connection, bdns_code: str) -> dict | None:
    """Everything the detail view needs, or None if the code is not in grants-db."""
    row = conn.execute(GRANT_DETAIL_SQL, (bdns_code,)).fetchone()
    if row is None:
        return None
    # Empty strings from the BDNS mean "no data".
    return {key: (None if value == "" else value) for key, value in row.items()}


# Near-identical grants (task 4.6, grants-db/migrations/009_variant_key.sql). Cancelled grants are
# never counted; closed ones only when the search includes them.
VARIANT_COUNTS_SQL = f"""
SELECT variant_key, count(*) - 1 AS others
FROM (SELECT variant_key, {STATUS_SQL} FROM grants WHERE variant_key = ANY(%(keys)s)) g
WHERE status <> 'cancelled' AND (%(include_closed)s OR status <> 'closed')
GROUP BY variant_key
"""


def variant_counts(conn: psycopg.Connection, keys: list[str], include_closed: bool) -> dict[str, int]:
    """How many other grants each group has (variant_key -> count)."""
    if not keys:
        return {}
    rows = conn.execute(VARIANT_COUNTS_SQL, {"keys": keys, "include_closed": include_closed}).fetchall()
    return {row["variant_key"]: row["others"] for row in rows}


VARIANTS_SQL = f"""
SELECT bdns_code, title, deadline, {STATUS_SQL}
FROM grants
WHERE variant_key = (SELECT variant_key FROM grants WHERE bdns_code = %(code)s)
  AND bdns_code <> %(code)s AND status <> 'cancelled'
ORDER BY deadline NULLS LAST, bdns_code
"""


def load_variants(conn: psycopg.Connection, bdns_code: str) -> list[dict]:
    """The other grants of the same group, for the detail view (none if it has no group)."""
    return conn.execute(VARIANTS_SQL, {"code": bdns_code}).fetchall()


# Assistant (task 3.5): what it needs of a grant.
ASSISTANT_GRANT_SQL = """
SELECT bdns_code, title, text_source, source_url FROM grants WHERE bdns_code = %s
"""


def load_assistant_grant(conn: psycopg.Connection, code: str) -> dict | None:
    return conn.execute(ASSISTANT_GRANT_SQL, (code,)).fetchone()
