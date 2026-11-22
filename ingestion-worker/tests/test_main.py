"""Tests for the worker entry point: schedule, days window, run bookkeeping, catch-up and lock."""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from worker import main, runs
from worker.normalize import SaveStats

MADRID = ZoneInfo("Europe/Madrid")
NOW = datetime(2026, 11, 17, 15, 0, tzinfo=timezone.utc)
ENV = {"INGEST_INITIAL_DAYS": "30", "INGEST_UPDATE_DAYS": "14"}


class FakeDB:
    """A tiny stand-in for grants-db: answers the queries main.py and runs.py make,
    keeping the ingest_runs table as a list of dicts."""

    def __init__(self, grants_empty=False, lock_free=True, ingest_runs=None):
        self.grants_empty = grants_empty
        self.lock_free = lock_free
        self.ingest_runs = ingest_runs or []
        self.queries: list[str] = []

    def execute(self, sql, params=None):
        self.queries.append(sql)
        value, rowcount = None, 0
        if "NOT EXISTS (SELECT 1 FROM grants)" in sql:
            value = (self.grants_empty,)
        elif "pg_try_advisory_lock" in sql:
            value = (self.lock_free,)
        elif "WHERE status = 'ok'" in sql:  # last_ok_run
            ok = sorted((r for r in self.ingest_runs if r["status"] == "ok"), key=lambda r: r["finished_at"])
            value = (ok[-1]["started_at"], ok[-1]["finished_at"]) if ok else None
        elif "finished_at IS NOT NULL" in sql:  # last_failure_at
            done = [r for r in self.ingest_runs if r.get("finished_at") and r.get("error") != "interrupted"]
            last = max(done, key=lambda r: r["finished_at"], default=None)
            value = (last["status"], last["finished_at"]) if last else None
        elif "error = 'interrupted'" in sql:  # MARK_INTERRUPTED_SQL
            for row in self.ingest_runs:
                if row["status"] == "running":
                    row.update(status="failed", error="interrupted")
                    rowcount += 1
        elif sql.startswith("INSERT INTO ingest_runs"):
            self.ingest_runs.append({"id": len(self.ingest_runs) + 1, "status": "running"})
            value = (len(self.ingest_runs),)
        elif "SET status = 'ok'" in sql:
            new, updated, run_id = params
            self.row(run_id).update(status="ok", grants_new=new, grants_updated=updated)
        elif "SET status = 'failed'" in sql:
            error, run_id = params
            self.row(run_id).update(status="failed", error=error)
        return type("Cursor", (), {"fetchone": lambda _self: value, "rowcount": rowcount})()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def row(self, run_id):
        return next(r for r in self.ingest_runs if r["id"] == run_id)


def ok_run(hours_ago: float) -> dict:
    finished = NOW - timedelta(hours=hours_ago)
    return {"id": 1, "status": "ok", "started_at": finished - timedelta(hours=1), "finished_at": finished}


# ---------- schedule ----------


def test_scheduler_runs_every_night_at_three_madrid_time():
    scheduler = main.build_scheduler("0 3 * * *")
    trigger = scheduler.get_job("ingestion").trigger

    next_run = trigger.get_next_fire_time(None, datetime(2026, 11, 13, 18, 0, tzinfo=MADRID))

    assert next_run == datetime(2026, 11, 14, 3, 0, tzinfo=MADRID)


def test_missed_runs_are_run_late_and_only_once():
    job = main.build_scheduler("0 3 * * *").get_job("ingestion")

    assert job.misfire_grace_time is None  # however late (e.g. laptop asleep at 03:00)
    assert job.coalesce is True  # several missed nights -> a single run
    assert job.max_instances == 1


@pytest.mark.parametrize("cron", ["not a cron", "0 25 * * *"])
def test_invalid_cron_is_rejected(cron):
    with pytest.raises(ValueError):
        main.build_scheduler(cron)


# ---------- catch-up check (at start-up and every 15 minutes) ----------


def test_catch_up_check_runs_every_15_minutes_starting_at_start_up():
    start = datetime(2026, 11, 18, 8, 0, tzinfo=MADRID)
    job = main.build_scheduler("0 3 * * *", now=start).get_job("catch-up")

    assert job.next_run_time == start  # first check right away
    assert job.trigger.interval == timedelta(minutes=15)
    assert job.max_instances == 1 and job.coalesce is True and job.misfire_grace_time is None


def test_catch_up_is_due_when_the_last_ok_run_is_older_than_24_hours():
    assert main.catch_up_due(FakeDB(ingest_runs=[ok_run(hours_ago=30)]), now=NOW) is True


def test_no_catch_up_when_the_last_ok_run_is_recent():
    assert main.catch_up_due(FakeDB(ingest_runs=[ok_run(hours_ago=12)]), now=NOW) is False


def test_failed_runs_do_not_count_as_recent():
    failed = {**ok_run(hours_ago=2), "id": 2, "status": "failed"}
    assert main.catch_up_due(FakeDB(ingest_runs=[ok_run(hours_ago=30), failed]), now=NOW) is True


def failed_run(minutes_ago: float, error: str = "BdnsError: GET /convocatorias failed") -> dict:
    finished = NOW - timedelta(minutes=minutes_ago)
    return {"id": 9, "status": "failed", "started_at": finished, "finished_at": finished, "error": error}


@pytest.mark.parametrize("minutes_ago, due", [(20, False), (59, False), (61, True)])
def test_after_a_failed_run_the_next_attempt_waits_an_hour(minutes_ago, due):
    db = FakeDB(ingest_runs=[ok_run(hours_ago=30), failed_run(minutes_ago)])
    assert main.catch_up_due(db, now=NOW) is due


def test_a_run_cut_off_by_a_shutdown_does_not_delay_the_catch_up():
    db = FakeDB(ingest_runs=[ok_run(hours_ago=30), failed_run(minutes_ago=1, error="interrupted")])
    assert main.catch_up_due(db, now=NOW) is True


def test_catch_up_when_there_has_never_been_a_successful_run():
    assert main.catch_up_due(FakeDB(grants_empty=True), now=NOW) is True


def test_old_running_row_is_marked_failed_by_the_check():
    db = FakeDB(ingest_runs=[ok_run(hours_ago=5), {"id": 2, "status": "running"}])

    main.catch_up_due(db, now=NOW)

    assert db.row(2)["status"] == "failed" and db.row(2)["error"] == "interrupted"
    assert any("pg_advisory_unlock" in q for q in db.queries)  # the check releases the lock


@pytest.mark.parametrize("hours_ago, runs_ingestion", [(30, True), (12, False)])
def test_catch_up_job_runs_an_ingestion_only_when_due(monkeypatch, hours_ago, runs_ingestion):
    """E.g. the laptop slept through 03:00: within 15 minutes of waking up the check finds
    data older than 24 h and starts a run, without waiting for the delayed nightly job."""
    db = FakeDB(ingest_runs=[ok_run(hours_ago=hours_ago)])
    started = []
    monkeypatch.setenv("GRANTS_DB_URL", "postgresql://test")
    monkeypatch.setattr(main.psycopg, "connect", lambda url, autocommit: db)
    monkeypatch.setattr(main, "ingest_once", lambda days=None: started.append(True))
    monkeypatch.setattr(main, "datetime", type("FrozenDatetime", (datetime,), {"now": staticmethod(lambda tz=None: NOW)}))

    main.catch_up_job()

    assert started == ([True] if runs_ingestion else [])


def test_failed_catch_up_check_does_not_stop_the_scheduler(monkeypatch, caplog):
    def broken(url, autocommit):
        raise ConnectionError("grants-db unreachable")

    monkeypatch.setenv("GRANTS_DB_URL", "postgresql://test")
    monkeypatch.setattr(main.psycopg, "connect", broken)

    main.catch_up_job()  # must not raise

    assert "Catch-up check failed" in caplog.text


def test_running_row_is_left_alone_while_another_run_holds_the_lock():
    db = FakeDB(lock_free=False, ingest_runs=[{"id": 1, "status": "running"}])  # e.g. a manual --once

    assert runs.mark_interrupted_runs(db) == 0
    assert db.row(1)["status"] == "running"


# ---------- days window ----------


def test_first_load_uses_initial_days_and_later_runs_update_days():
    assert main.days_to_fetch(FakeDB(grants_empty=True), ENV, NOW) == 30
    assert main.days_to_fetch(FakeDB(ingest_runs=[ok_run(hours_ago=24)]), ENV, NOW) == 14


def test_window_grows_to_cover_a_long_gap_but_never_beyond_initial_days():
    assert main.days_to_fetch(FakeDB(ingest_runs=[ok_run(hours_ago=20 * 24)]), ENV, NOW) == 22
    assert main.days_to_fetch(FakeDB(ingest_runs=[ok_run(hours_ago=90 * 24)]), ENV, NOW) == 30


# ---------- one run ----------


class FakeBdns:
    stats = "stats"

    def fetch_competitive_grants(self, days):
        return iter([])


@pytest.fixture
def quiet_run(monkeypatch):
    """run_ingestion without BDNS, Postgres upserts or Qdrant."""
    monkeypatch.setattr(main, "save_grants", lambda conn, records: SaveStats(new=3, updated=5))
    monkeypatch.setattr(main, "refresh_statuses", lambda conn: 0)
    monkeypatch.setattr(main.pdf_text, "fill_pdf_texts", lambda conn, bdns: 0)
    monkeypatch.setattr(main.chunk_embed, "run", lambda conn, qdrant, embedder: [])
    monkeypatch.setattr(main.summaries, "run", lambda conn: None)


def test_successful_run_is_recorded_with_counts(quiet_run):
    db = FakeDB()

    assert main.run_ingestion(db, FakeBdns(), qdrant=None, embedder=None, days=14) is True
    assert db.ingest_runs == [{"id": 1, "status": "ok", "grants_new": 3, "grants_updated": 5}]


def test_failed_run_is_recorded_and_the_lock_released(quiet_run, monkeypatch):
    def broken(conn, qdrant, embedder):
        raise ConnectionError("Qdrant unreachable")

    monkeypatch.setattr(main.chunk_embed, "run", broken)
    db = FakeDB()

    with pytest.raises(ConnectionError):
        main.run_ingestion(db, FakeBdns(), qdrant=None, embedder=None, days=14)
    assert db.row(1)["status"] == "failed"
    assert db.row(1)["error"] == "ConnectionError: Qdrant unreachable"
    assert "pg_advisory_unlock" in db.queries[-1]


def test_run_is_skipped_when_another_one_holds_the_lock():
    db = FakeDB(lock_free=False)

    assert main.run_ingestion(db, bdns=None, qdrant=None, embedder=None) is False
    assert db.ingest_runs == []  # not recorded
    assert not any("pg_advisory_unlock" in q for q in db.queries)  # nothing to release


def test_failed_scheduled_run_does_not_stop_the_scheduler(monkeypatch, caplog):
    def broken(days=None):
        raise ConnectionError("BDNS unreachable")

    monkeypatch.setattr(main, "ingest_once", broken)

    main.scheduled_job()  # must not raise

    assert "Ingestion run failed" in caplog.text
