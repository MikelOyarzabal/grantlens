"""Tests for the worker entry point: schedule, days window, lock and error handling."""

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest

from worker import main

MADRID = ZoneInfo("Europe/Madrid")


class FakeConn:
    """Answers the few queries main.py makes itself."""

    def __init__(self, grants_empty=False, lock_free=True):
        self.grants_empty = grants_empty
        self.lock_free = lock_free
        self.queries: list[str] = []

    def execute(self, sql, params=None):
        self.queries.append(sql)
        value = self.grants_empty if "NOT EXISTS" in sql else self.lock_free
        return type("Cursor", (), {"fetchone": lambda _self: (value,)})()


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


def test_first_load_uses_initial_days_and_later_runs_update_days():
    env = {"INGEST_INITIAL_DAYS": "30", "INGEST_UPDATE_DAYS": "14"}

    assert main.days_to_fetch(FakeConn(grants_empty=True), env) == 30
    assert main.days_to_fetch(FakeConn(grants_empty=False), env) == 14


def test_run_is_skipped_when_another_one_holds_the_lock():
    conn = FakeConn(lock_free=False)

    assert main.run_ingestion(conn, bdns=None, qdrant=None, embedder=None) is False
    assert not any("pg_advisory_unlock" in q for q in conn.queries)  # nothing to release


def test_failed_scheduled_run_does_not_stop_the_scheduler(monkeypatch, caplog):
    def broken(days=None):
        raise ConnectionError("BDNS unreachable")

    monkeypatch.setattr(main, "ingest_once", broken)

    main.scheduled_job()  # must not raise

    assert "Ingestion run failed" in caplog.text


@pytest.mark.parametrize("cron", ["not a cron", "0 25 * * *"])
def test_invalid_cron_is_rejected(cron):
    with pytest.raises(ValueError):
        main.build_scheduler(cron)
