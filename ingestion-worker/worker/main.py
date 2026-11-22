"""Ingestion worker entry point.

One ingestion run = BDNS download -> grants-db (normalize) -> statuses -> PDF text of grants
without an extract (pdf_text) -> Qdrant (chunk_embed) -> AI summaries (summaries, at most
SUMMARY_LIMIT_PER_RUN per run; skipped if no LLM is configured or reachable).

    python -m worker.main               # scheduler: runs every night (INGEST_CRON)
    python -m worker.main --once        # one run now, then exit
    python -m worker.main --once --days 30

How many days back each run looks:
- First load (grants table empty): INGEST_INITIAL_DAYS (30).
- Nightly runs: INGEST_UPDATE_DAYS (14). Long enough to pick up the official extracts that
  the BDNS adds days after a grant appears (see docs/architecture.md, finding 7).
  If the last successful run is older than that, the window grows to cover the gap
  (at most INGEST_INITIAL_DAYS).

Catch-up: at start-up and then every 15 minutes, the worker checks whether there has been a
successful run in the last 24 h. If not (the laptop was off or asleep at 03:00, Docker was
closed, the nightly run failed...), a run starts right away, in the scheduler's background
thread. After a failed run it waits an hour, so a BDNS outage is retried once an hour. One check covers restarts, sleep and a missed 03:00 run. Every run is recorded in
ingest_runs (worker/runs.py), and the advisory lock keeps it apart from the nightly run.

Why not rely on the 03:00 job alone: while the laptop sleeps, Docker's virtual machine is
suspended and APScheduler's timer stops with it, so the nightly job fires hours late. A
15-minute job makes the scheduler wake up at most 15 minutes after the machine does.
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
from apscheduler.triggers.interval import IntervalTrigger
from qdrant_client import QdrantClient

from common.embeddings import Embedder, SentenceTransformerEmbedder
from common.migrate import run_migrations
from worker import chunk_embed, pdf_text, runs, summaries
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
            with_pdf = pdf_text.fill_pdf_texts(conn, bdns)
            indexed = chunk_embed.run(conn, qdrant, embedder)
            # Last, and never fails the run: the grants are already saved and searchable.
            summarized = summaries.run(conn)
        except Exception as exc:
            runs.fail_run(conn, run_id, f"{type(exc).__name__}: {exc}")
            raise
        runs.finish_run(conn, run_id, saved.new, saved.updated)

        log.info(
            "Ingestion finished in %.0f s: %s new and %s updated grants, %s statuses changed, "
            "%s with new PDF text, %s re-indexed, %s. %s",
            time.monotonic() - started, saved.new, saved.updated, changed, with_pdf, len(indexed),
            summarized or "no AI summaries", bdns.stats,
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


def build_scheduler(cron: str, now: datetime | None = None) -> BlockingScheduler:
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
    scheduler.add_job(
        catch_up_job,
        IntervalTrigger(seconds=runs.CATCH_UP_CHECK_EVERY.total_seconds(), timezone=TIMEZONE),
        id="catch-up",
        next_run_time=now or datetime.now(ZoneInfo(TIMEZONE)),  # first check right at start-up
        max_instances=1,  # a check that is running a catch-up is not started again
        coalesce=True,
        misfire_grace_time=None,
    )
    return scheduler


def catch_up_due(conn: psycopg.Connection, now: datetime | None = None) -> bool:
    """Tidy up interrupted runs, and tell whether a catch-up run should start now: no run
    succeeded in the last 24 h, and the last run did not fail in the last hour."""
    interrupted = runs.mark_interrupted_runs(conn)
    if interrupted:
        log.warning("Marked %s interrupted ingestion run(s) as failed", interrupted)

    now = now or datetime.now(timezone.utc)
    _, last_ok_at = runs.last_ok_run(conn)
    if not runs.needs_catch_up(last_ok_at, now):
        log.debug("Last successful ingestion: %s; no catch-up needed", last_ok_at)
        return False
    # A run that failed less than an hour ago (e.g. the BDNS is down): wait, so a failing
    # source is tried once an hour. Runs cut off by a shutdown do not count.
    failure_at = runs.last_failure_at(conn)
    if runs.failed_recently(failure_at, now):
        log.info("Last ingestion failed at %s; next catch-up attempt after an hour", failure_at)
        return False
    log.info("Last successful ingestion: %s; starting a catch-up run now", last_ok_at)
    return True


def catch_up_job() -> None:
    """Every 15 minutes (and at start-up): run now if the data is more than 24 h old."""
    try:
        with psycopg.connect(os.environ["GRANTS_DB_URL"], autocommit=True) as conn:
            due = catch_up_due(conn)
        if due:
            ingest_once()  # skips itself if the nightly run holds the lock
    except Exception:
        log.exception("Catch-up check failed")  # the next check, 15 minutes later, tries again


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

    now = datetime.now(ZoneInfo(TIMEZONE))
    next_run = scheduler.get_job("ingestion").trigger.get_next_fire_time(None, now)
    log.info(
        "Scheduler started (cron '%s', %s). Next nightly run: %s. Catch-up check every %s",
        cron, TIMEZONE, next_run, runs.CATCH_UP_CHECK_EVERY,
    )  # fmt: skip
    scheduler.start()


if __name__ == "__main__":
    main()
