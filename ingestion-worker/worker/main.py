"""Ingestion worker entry point.

One ingestion run = BDNS download -> grants-db (normalize) -> statuses -> Qdrant (chunk_embed).

    python -m worker.main               # scheduler: runs every night (INGEST_CRON)
    python -m worker.main --once        # one run now, then exit
    python -m worker.main --once --days 30

How many days back each run looks:
- First load (grants table empty): INGEST_INITIAL_DAYS (30).
- Nightly runs: INGEST_UPDATE_DAYS (14). Long enough to pick up the official extracts that
  the BDNS adds days after a grant appears (see docs/architecture.md, finding 7).
"""

from __future__ import annotations

import argparse
import logging
import os
import time
from datetime import datetime
from zoneinfo import ZoneInfo

import psycopg
from apscheduler.schedulers.blocking import BlockingScheduler
from apscheduler.triggers.cron import CronTrigger
from qdrant_client import QdrantClient

from common.embeddings import Embedder, SentenceTransformerEmbedder
from common.migrate import run_migrations
from worker import chunk_embed
from worker.bdns import BdnsClient, client_from_env
from worker.normalize import refresh_statuses, save_grants, to_record

log = logging.getLogger("ingestion-worker")

TIMEZONE = "Europe/Madrid"
INGEST_LOCK_ID = 727003  # only one ingestion run at a time (scheduled or manual)


def days_to_fetch(conn: psycopg.Connection, env: dict[str, str] = os.environ) -> int:
    empty = conn.execute("SELECT NOT EXISTS (SELECT 1 FROM grants)").fetchone()[0]
    name, default = ("INGEST_INITIAL_DAYS", "30") if empty else ("INGEST_UPDATE_DAYS", "14")
    return int(env.get(name, default))


def run_ingestion(
    conn: psycopg.Connection,
    bdns: BdnsClient,
    qdrant: QdrantClient,
    embedder: Embedder,
    days: int | None = None,
) -> bool:
    """One full run. Returns False if another run already holds the lock."""
    if not conn.execute("SELECT pg_try_advisory_lock(%s)", (INGEST_LOCK_ID,)).fetchone()[0]:
        log.warning("Another ingestion run is in progress; skipping this one")
        return False
    try:
        days = days or days_to_fetch(conn)
        started = time.monotonic()
        log.info("Ingestion started: last %s days", days)

        saved = save_grants(conn, (to_record(d) for d in bdns.fetch_competitive_grants(days)))
        changed = refresh_statuses(conn)
        indexed = chunk_embed.run(conn, qdrant, embedder)

        log.info(
            "Ingestion finished in %.0f s: %s grants saved, %s statuses changed, %s re-indexed. %s",
            time.monotonic() - started, saved, changed, len(indexed), bdns.stats,
        )  # fmt: skip
        return True
    finally:
        conn.execute("SELECT pg_advisory_unlock(%s)", (INGEST_LOCK_ID,))


def ingest_once(days: int | None = None) -> None:
    """Open the connections, run once, and close them (used by --once and by each scheduled job)."""
    qdrant = QdrantClient(url=os.environ["QDRANT_URL"])
    with psycopg.connect(os.environ["GRANTS_DB_URL"], autocommit=True) as conn:
        run_ingestion(conn, client_from_env(), qdrant, _embedder(), days)


_EMBEDDER: SentenceTransformerEmbedder | None = None


def _embedder() -> SentenceTransformerEmbedder:
    # Loaded once per process: the model takes a few seconds and ~1 GB of memory.
    global _EMBEDDER
    if _EMBEDDER is None:
        _EMBEDDER = SentenceTransformerEmbedder()
    return _EMBEDDER


def scheduled_job() -> None:
    try:
        ingest_once()
    except Exception:
        # Log and keep the scheduler alive; the next night will try again.
        log.exception("Ingestion run failed")


def build_scheduler(cron: str) -> BlockingScheduler:
    scheduler = BlockingScheduler(timezone=TIMEZONE)
    scheduler.add_job(
        scheduled_job,
        CronTrigger.from_crontab(cron, timezone=TIMEZONE),
        id="ingestion",
        max_instances=1,  # never two runs at once
        coalesce=True,  # if several runs were missed, run only one
        # No time limit for a late run: on a laptop asleep at 03:00 the run happens as soon as
        # it wakes up (with a limit, a run missed by more than that is skipped until next night).
        misfire_grace_time=None,
    )
    return scheduler


def main() -> None:
    parser = argparse.ArgumentParser(description="GrantLens ingestion worker.")
    parser.add_argument("--once", action="store_true", help="run one ingestion now and exit")
    parser.add_argument("--days", type=int, help="days back to fetch (default: see module docstring)")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)

    run_migrations(os.environ["GRANTS_DB_URL"])

    if args.once:
        ingest_once(args.days)
        return

    cron = os.environ.get("INGEST_CRON", "0 3 * * *")
    scheduler = build_scheduler(cron)

    with psycopg.connect(os.environ["GRANTS_DB_URL"]) as conn:
        first_load = conn.execute("SELECT NOT EXISTS (SELECT 1 FROM grants)").fetchone()[0]
    if first_load:
        log.info("grants table is empty: running the first load now")
        scheduler.add_job(scheduled_job, id="first-load")  # runs as soon as the scheduler starts

    now = datetime.now(ZoneInfo(TIMEZONE))
    next_run = scheduler.get_job("ingestion").trigger.get_next_fire_time(None, now)
    log.info("Scheduler started (cron '%s', %s). Next run: %s", cron, TIMEZONE, next_run)
    scheduler.start()


if __name__ == "__main__":
    main()
