"""Minimal SQL migration runner for grants-db.

Applies every grants-db/migrations/*.sql file that has not been applied yet,
in filename order (001_, 002_, ...), each in its own transaction. Applied files
are recorded in the schema_migrations table.

Both search-service and ingestion-worker call it on startup; a PostgreSQL
advisory lock makes sure only one of them runs the migrations at a time.
"""

import logging
from pathlib import Path

import psycopg

log = logging.getLogger(__name__)

# <repo>/grants-db/migrations locally, /srv/grants-db/migrations inside the containers.
MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "grants-db" / "migrations"

# Arbitrary number; only one process at a time may run migrations.
LOCK_ID = 727002


def pending_migrations(files: list[str], applied: set[str]) -> list[str]:
    return sorted(f for f in files if f.endswith(".sql") and f not in applied)


def run_migrations(db_url: str, migrations_dir: Path = MIGRATIONS_DIR) -> list[str]:
    with psycopg.connect(db_url, autocommit=True) as conn:
        conn.execute("SELECT pg_advisory_lock(%s)", (LOCK_ID,))
        try:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                  filename   TEXT PRIMARY KEY,
                  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
                )
                """
            )
            applied = {row[0] for row in conn.execute("SELECT filename FROM schema_migrations")}
            pending = pending_migrations([p.name for p in migrations_dir.iterdir()], applied)

            for name in pending:
                sql = (migrations_dir / name).read_text(encoding="utf-8")
                with conn.transaction():
                    conn.execute(sql)
                    conn.execute("INSERT INTO schema_migrations (filename) VALUES (%s)", (name,))
                log.info("Applied migration %s", name)
            return pending
        finally:
            conn.execute("SELECT pg_advisory_unlock(%s)", (LOCK_ID,))
