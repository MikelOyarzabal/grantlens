"""Demo data (task 4.4): a snapshot of grants-db that loads without the BDNS or the LLM.

    python -m worker.demo_data --export                     # write demo/grants.json.gz
    python -m worker.demo_data --export --on 2026-12-15     # keep what is still open that day
    python -m worker.demo_data --load                       # load it and index it in Qdrant

Export: up to --limit grants (400) that are not cancelled and still open on the --on day (or
have no deadline date). First the best matches of the demo queries (DEMO_QUERIES, searched in
Qdrant like /grants/search does), then the rest, those with an official text and an AI summary
first. Each grant keeps its BDNS response (raw), its texts and its AI summary; text_hash and
the vectors are not exported (the vectors depend on the embedding model and would take ~30 MB).

Load: applies the migrations, upserts the grants by bdns_code (an existing grant is replaced
by the exported one) and embeds them into Qdrant with chunk_embed, as an ingestion run does
(about 1 minute per 100 grants on a CPU). It calls neither the BDNS nor the LLM, and it does not
write an ingest_runs row: /api/health's last_ingest_ok_at keeps meaning "last real BDNS load".
It takes the ingestion's advisory lock, so it never runs at the same time as a load.
"""

from __future__ import annotations

import argparse
import gzip
import json
import logging
import os
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb
from qdrant_client import QdrantClient
from qdrant_client import models as qm

from common import interests
from common.embeddings import Embedder
from common.migrate import run_migrations
from worker import chunk_embed, runs
from worker.normalize import refresh_statuses

log = logging.getLogger(__name__)

DEFAULT_FILE = Path(os.environ.get("DEMO_DATA_FILE", "/srv/demo/grants.json.gz"))
DEFAULT_LIMIT = 400
PER_QUERY = 10
FORMAT_VERSION = 1

# The searches of the demo script (docs/demo-checklist.md): their grants must be in the export.
SCRIPT_QUERIES = [
    "ayudas al emprendimiento juvenil en Andalucía",
    "ayudas para el material escolar de mis hijos y por tener un bebé",
    "ayudas para bandas de música, corales y grupos de baile tradicional gallego",
    "ayudas de vivienda para jóvenes en Soria",
    "ayudas a la contratación de jóvenes",
]

# The queries of the demo: the searches of the script, the home-page examples, the test queries of
# docs/search-eval.md and, for "Convocatorias para ti", the search of every interest of the profile
# with its variants.
DEMO_QUERIES = [
    *SCRIPT_QUERIES,
    "Soy estudiante de máster y quiero irme de Erasmus",
    "Quiero montar mi propio negocio",
    "Ayudas al alquiler de vivienda para jóvenes",
    "Subvenciones para una asociación cultural",
    "becas para estudiar música en un conservatorio",
    "subvención a empresas por contratar a personas desempleadas",
    "ayudas para asociaciones que organizan festivales y actividades culturales",
    "contrato predoctoral para hacer el doctorado",
    "ayudas para personas con discapacidad o en situación de dependencia",
    "ayudas para el comedor escolar y los libros de texto de mis hijos",
    "becas para estudiantes universitarios",
    *interests.all_queries(),
]

# Every column of grants that is exported. Not exported: id (generated), text_hash, indexed_at
# and updated_at (written again when the grant is loaded and indexed).
COLUMNS = [
    "bdns_code", "title", "issuing_body", "region", "beneficiary_types", "budget_eur", "max_amount_eur",
    "open_date", "deadline", "deadline_text", "status", "source_url", "boe_id", "full_text", "pdf_text",
    "pdf_checked_at", "text_source", "raw", "ai_summary", "ai_summary_model", "ai_summary_at",
    "ai_summary_status", "ai_summary_review", "first_seen_at",
]  # fmt: skip
DATE_COLUMNS = {"open_date", "deadline"}
TIMESTAMP_COLUMNS = {"pdf_checked_at", "ai_summary_at", "first_seen_at"}

# Not cancelled, and open on that day or without a deadline date.
AVAILABLE = "status <> 'cancelled' AND (deadline IS NULL OR deadline >= %(on)s)"


# ---------- export ----------


def query_matches(qdrant: QdrantClient, embedder: Embedder, on: date, per_query: int = PER_QUERY) -> list[str]:
    """The best grants of each demo query, still open on `on` (best first, no repeats)."""
    deadline_ok = qm.Filter(
        should=[
            qm.FieldCondition(key="deadline", range=qm.Range(gte=chunk_embed._timestamp(on))),
            qm.IsNullCondition(is_null=qm.PayloadField(key="deadline")),
        ]
    )
    codes: list[str] = []
    for vector in embedder.encode(DEMO_QUERIES):
        groups = qdrant.query_points_groups(
            chunk_embed.COLLECTION,
            group_by="grant_id",
            query=vector,
            query_filter=qm.Filter(must=[deadline_ok]),
            limit=per_query,
            group_size=1,
        ).groups
        codes += [str(g.id) for g in groups if str(g.id) not in codes]
    return codes


def choose(conn: psycopg.Connection, preferred: list[str], on: date, limit: int) -> list[str]:
    """The demo queries' grants first, then the others with a text and a summary.

    IS TRUE in the ORDER BY: a NULL comparison (no summary yet) would otherwise sort first with DESC.
    """
    available = {
        row[0] for row in conn.execute(f"SELECT bdns_code FROM grants WHERE {AVAILABLE}", {"on": on}).fetchall()
    }
    chosen = [code for code in preferred if code in available][:limit]
    rest = conn.execute(
        f"""SELECT bdns_code FROM grants WHERE {AVAILABLE}
            ORDER BY (text_source IN ('extract', 'pdf')) IS TRUE DESC, (ai_summary_status = 'ok') IS TRUE DESC,
                     deadline NULLS LAST, bdns_code""",
        {"on": on},
    ).fetchall()
    for (code,) in rest:
        if len(chosen) >= limit:
            break
        if code not in chosen:
            chosen.append(code)
    return chosen


def _jsonable(value):
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    return value


def read_grants(conn: psycopg.Connection, codes: list[str]) -> list[dict]:
    rows = conn.execute(
        f"SELECT {', '.join(COLUMNS)} FROM grants WHERE bdns_code = ANY(%s) ORDER BY bdns_code",
        (codes,),
    ).fetchall()
    return [{col: _jsonable(value) for col, value in zip(COLUMNS, row, strict=True)} for row in rows]


def write_file(path: Path, grants: list[dict], on: date, embedding_model: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = {
        "format": FORMAT_VERSION,
        "exported_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "open_on": on.isoformat(),
        "embedding_model": embedding_model,
        "grants": grants,
    }
    with gzip.open(path, "wt", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))


def export(conn, qdrant, embedder: Embedder, path: Path, on: date, limit: int) -> int:
    codes = choose(conn, query_matches(qdrant, embedder, on), on, limit)
    grants = read_grants(conn, codes)
    write_file(path, grants, on, embedder.model_name)
    with_summary = sum(1 for g in grants if g["ai_summary_status"] == "ok")
    log.info("Exported %s grants (%s with an AI summary, open on %s) to %s", len(grants), with_summary, on, path)
    return len(grants)


# ---------- load ----------

UPSERT_SQL = f"""
INSERT INTO grants ({", ".join(COLUMNS)}, text_hash, updated_at)
VALUES ({", ".join(f"%({c})s" for c in COLUMNS)}, NULL, now())
ON CONFLICT (bdns_code) DO UPDATE SET
  {", ".join(f"{c} = EXCLUDED.{c}" for c in COLUMNS if c != "bdns_code")},
  text_hash = NULL, updated_at = now()
"""  # text_hash NULL: chunk_embed embeds the grant again


def read_file(path: Path) -> dict:
    with gzip.open(path, "rt", encoding="utf-8") as f:
        data = json.load(f)
    if data.get("format") != FORMAT_VERSION:
        raise ValueError(f"{path}: unknown demo data format {data.get('format')!r}")
    return data


def _row(grant: dict) -> dict:
    row = {c: grant.get(c) for c in COLUMNS}
    for c in DATE_COLUMNS:
        row[c] = date.fromisoformat(row[c]) if row[c] else None
    for c in TIMESTAMP_COLUMNS:
        row[c] = datetime.fromisoformat(row[c]) if row[c] else None
    row["raw"] = Jsonb(row["raw"]) if row["raw"] is not None else None
    return row


def load(conn, qdrant, embedder: Embedder, path: Path) -> int:
    data = read_file(path)
    if data["embedding_model"] != embedder.model_name:
        log.info("Exported with %s, indexed now with %s", data["embedding_model"], embedder.model_name)
    with conn.transaction():
        for grant in data["grants"]:
            conn.execute(UPSERT_SQL, _row(grant))
    refresh_statuses(conn)  # status depends on today's date, not on the export day
    log.info(
        "Loaded %s grants from %s (exported %s); indexing them in Qdrant…",
        len(data["grants"]),
        path,
        data["exported_at"],
    )
    chunk_embed.run(conn, qdrant, embedder)
    return len(data["grants"])


# ---------- command ----------


def main() -> None:
    parser = argparse.ArgumentParser(description="Export or load the demo data (task 4.4).")
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--export", action="store_true", help="write the demo data file from grants-db")
    action.add_argument("--load", action="store_true", help="load the demo data file into grants-db and Qdrant")
    parser.add_argument("--file", type=Path, default=DEFAULT_FILE, help=f"default: {DEFAULT_FILE}")
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT, help="export: grants at most")
    parser.add_argument("--on", type=date.fromisoformat, default=date.today(), help="export: still open on this day")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    from common.embeddings import SentenceTransformerEmbedder

    db_url = os.environ["GRANTS_DB_URL"]
    run_migrations(db_url)
    qdrant = QdrantClient(url=os.environ["QDRANT_URL"])
    embedder = SentenceTransformerEmbedder()
    with psycopg.connect(db_url, autocommit=True) as conn:
        if args.export:
            export(conn, qdrant, embedder, args.file, args.on, args.limit)
            return
        # Never at the same time as an ingestion run (same advisory lock)
        if not conn.execute("SELECT pg_try_advisory_lock(%s)", (runs.INGEST_LOCK_ID,)).fetchone()[0]:
            # On a fresh install the worker starts its first BDNS load (2-3 h) as soon as it
            # starts, so say how to load the demo data now instead of waiting for it.
            raise SystemExit(
                "An ingestion run is in progress (on a fresh install, the worker's first load "
                "from the BDNS, 2-3 hours). To load the demo data now, from src/:\n"
                "  docker compose stop ingestion-worker\n"
                "  docker compose run --rm ingestion-worker python -m worker.demo_data --load\n"
                "  docker compose start ingestion-worker"
            )
        try:
            load(conn, qdrant, embedder, args.file)
        finally:
            conn.execute("SELECT pg_advisory_unlock(%s)", (runs.INGEST_LOCK_ID,))


if __name__ == "__main__":
    main()
