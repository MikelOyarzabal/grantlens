"""Ingestion worker entry point.

One ingestion run = BDNS download -> grants-db (normalize) -> statuses -> Qdrant (chunk_embed).

    python -m worker.main               # scheduler: runs every night (INGEST_CRON)
    python -m worker.main --once        # one run now, then exit
    python -m worker.main --once --days 30

How many days back each run looks:
- First load (grants table empty): INGEST_INITIAL_DAYS (30).
- Nightly runs: INGEST_UPDATE_DAYS (14). Long enough to pick up the official extracts that
  the BDNS adds days after a grant appears (see docs/architecture.md, finding 7).
  If the last successful run is older than that, the window grows to cover the gap
  (at most INGEST_INITIAL_DAYS).

Catch-up: when the worker starts and there is no successful run in the last 24 h (the
laptop was off at 03:00, Docker was closed...), one run starts right away, in the
scheduler's background thread. Every run is recorded in ingest_runs (worker/runs.py).
"""

from __future__ import annotations

import argparse
import logging
import os
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import psycopg
from apscheduler.schedulers.blocking import BlockingScheduler
from apscheduler.triggers.cron import CronTrigger
from qdrant_client import QdrantClient

from common.embeddings import Embedder, SentenceTransformerEmbedder
from common.migrate import run_migrations
from worker import chunk_embed, runs
from worker.bdns import BdnsClient, client_from_env
from worker.normalize import refresh_statuses, save_grants, to_record

log = logging.getLogger("ingestion-worker")

TIMEZONE = "Europe/Madrid"


def days_to_fetch(
    conn: psycopg.Connection, env: dict[str, str] = os.environ, now: datetime | None = None
) -> int:
    initial = int(env.get("INGEST_INITIAL_DAYS", "30"))
    if conn.execute("SELECT NOT EXISTS (SELECT 1 FROM grants)").fetchone()[0]:
        return initial
    last_ok_started_at, _ = runs.last_ok_run(conn)
    now = now or datetime.now(timezone.utc)
    return runs.days_since(last_ok_started_at, now, int(env.get("INGEST_UPDATE_DAYS", "14")), initial)


def run_ingestion(
    conn: psycopg.Connection,
    bdns: BdnsClient,
    qdrant: QdrantClient,
    embedder: Embedder,
    days: int | None = None,
) -> bool:
    """One full run, recorded in ingest_runs. Returns False if another run holds the lock."""
    # Second guard after APScheduler's max_instances=1: the catch-up job, the nightly job
    # and a manual --once are different jobs or processes, so only PostgreSQL sees them all.
    if not conn.execute("SELECT pg_try_advisory_lock(%s)", (runs.INGEST_LOCK_ID,)).fetchone()[0]:
        log.warning("Another ingestion run is in progress; skipping this one")
        return False
    try:
        run_id = runs.start_run(conn)
        try:
            days = days or days_to_fetch(conn)
            started = time.monotonic()
            log.info("Ingestion started: last %s days", days)

            saved = save_grants(conn, (to_record(d) for d in bdns.fetch_competitive_grants(days)))
            changed = refresh_statuses(conn)
            indexed = chunk_embed.run(conn, qdrant, embedder)
        except Exception as exc:
            runs.fail_run(conn, run_id, f"{type(exc).__name__}: {exc}")
            raise
        runs.finish_run(conn, run_id, saved.new, saved.updated)

        log.info(
            "Ingestion finished in %.0f s: %s new and %s updated grants, %s statuses changed, "
            "%s re-indexed. %s",
            time.monotonic() - started, saved.new, saved.updated, changed, len(indexed), bdns.stats,
        )  # fmt: skip
        return True
    finally:
        conn.execute("SELECT pg_advisory_unlock(%s)", (runs.INGEST_LOCK_ID,))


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


def add_catch_up_job(scheduler: BlockingScheduler, conn: psycopg.Connection, now: datetime | None = None) -> bool:
    """At start-up: tidy up interrupted runs, and run now if no run succeeded in the last 24 h."""
    interrupted = runs.mark_interrupted_runs(conn)
    if interrupted:
        log.warning("Marked %s interrupted ingestion run(s) as failed", interrupted)

    _, last_ok_at = runs.last_ok_run(conn)
    if not runs.needs_catch_up(last_ok_at, now or datetime.now(timezone.utc)):
        log.info("Last successful ingestion: %s; no catch-up needed", last_ok_at)
        return False
    log.info("Last successful ingestion: %s; starting a catch-up run now", last_ok_at)
    # A job with no trigger runs once, as soon as the scheduler starts, in its thread pool:
    # the worker does not wait for it. The advisory lock keeps it apart from the nightly job.
    scheduler.add_job(scheduled_job, id="catch-up", max_instances=1, misfire_grace_time=None)
    return True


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

    with psycopg.connect(os.environ["GRANTS_DB_URL"], autocommit=True) as conn:
        add_catch_up_job(scheduler, conn)

    now = datetime.now(ZoneInfo(TIMEZONE))
    next_run = scheduler.get_job("ingestion").trigger.get_next_fire_time(None, now)
    log.info("Scheduler started (cron '%s', %s). Next run: %s", cron, TIMEZONE, next_run)
    scheduler.start()


if __name__ == "__main__":
    main()
