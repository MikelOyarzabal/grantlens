"""Bookkeeping of ingestion runs in the ingest_runs table (migration 005).

Every run is recorded: 'running' when it starts, then 'ok' or 'failed'. A row left in
'running' means the worker stopped halfway (e.g. the laptop was shut down); it is marked
'failed' the next time nobody holds the ingestion lock.

The last 'ok' run decides two things:
- whether a catch-up run is needed (none in the last 24 h). The worker checks this at
  start-up and then every 15 minutes (worker/main.py), and
- how many days back a run must look, so a long gap loses no grants.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta

import psycopg

INGEST_LOCK_ID = 727003  # PostgreSQL advisory lock: only one ingestion run at a time
CATCH_UP_AFTER = timedelta(hours=24)
CATCH_UP_CHECK_EVERY = timedelta(minutes=15)
RETRY_AFTER_FAILURE = timedelta(hours=1)  # if the BDNS is down, try once an hour, not every 15 min

MARK_INTERRUPTED_SQL = """
UPDATE ingest_runs SET status = 'failed', finished_at = now(), error = 'interrupted'
WHERE status = 'running'
"""


# ---------- decisions (pure functions, easy to test) ----------


def needs_catch_up(last_ok_at: datetime | None, now: datetime, max_age: timedelta = CATCH_UP_AFTER) -> bool:
    return last_ok_at is None or now - last_ok_at > max_age


def failed_recently(last_failure_at: datetime | None, now: datetime, wait: timedelta = RETRY_AFTER_FAILURE) -> bool:
    return last_failure_at is not None and now - last_failure_at < wait


def days_since(last_ok_started_at: datetime | None, now: datetime, update_days: int, initial_days: int) -> int:
    """Days back to fetch: the usual window, or longer if the last good run is older than that."""
    if last_ok_started_at is None:
        return update_days
    gap = math.ceil((now - last_ok_started_at) / timedelta(days=1)) + 1  # +1: overlap one day
    return min(max(update_days, gap), max(update_days, initial_days))


# ---------- ingest_runs table ----------


def start_run(conn: psycopg.Connection) -> int:
    # Only called while holding the lock, so any other 'running' row is a leftover.
    conn.execute(MARK_INTERRUPTED_SQL)
    return conn.execute("INSERT INTO ingest_runs DEFAULT VALUES RETURNING id").fetchone()[0]


def finish_run(conn: psycopg.Connection, run_id: int, grants_new: int, grants_updated: int) -> None:
    conn.execute(
        """UPDATE ingest_runs SET status = 'ok', finished_at = now(),
                  grants_new = %s, grants_updated = %s
           WHERE id = %s""",
        (grants_new, grants_updated, run_id),
    )


def fail_run(conn: psycopg.Connection, run_id: int, error: str) -> None:
    conn.execute(
        "UPDATE ingest_runs SET status = 'failed', finished_at = now(), error = %s WHERE id = %s",
        (error[:1000], run_id),
    )


def mark_interrupted_runs(conn: psycopg.Connection) -> int:
    """Mark leftover 'running' rows as 'failed', unless a run is really in progress right now."""
    if not conn.execute("SELECT pg_try_advisory_lock(%s)", (INGEST_LOCK_ID,)).fetchone()[0]:
        return 0  # someone is running an ingestion (e.g. a manual --once): its row is not stale
    try:
        return conn.execute(MARK_INTERRUPTED_SQL).rowcount
    finally:
        conn.execute("SELECT pg_advisory_unlock(%s)", (INGEST_LOCK_ID,))


def last_ok_run(conn: psycopg.Connection) -> tuple[datetime | None, datetime | None]:
    """(started_at, finished_at) of the last successful run, or (None, None)."""
    row = conn.execute(
        "SELECT started_at, finished_at FROM ingest_runs WHERE status = 'ok' ORDER BY finished_at DESC LIMIT 1"
    ).fetchone()
    return (row[0], row[1]) if row else (None, None)


def last_failure_at(conn: psycopg.Connection) -> datetime | None:
    """When the last finished run ended, if it failed (not counting runs cut off by a shutdown).
    None if the last finished run was 'ok'."""
    row = conn.execute(
        """SELECT status, finished_at FROM ingest_runs
           WHERE finished_at IS NOT NULL AND error IS DISTINCT FROM 'interrupted'
           ORDER BY finished_at DESC LIMIT 1"""
    ).fetchone()
    return row[1] if row and row[0] == "failed" else None
