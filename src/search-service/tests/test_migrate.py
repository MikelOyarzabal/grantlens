from common.migrate import MIGRATIONS_DIR, pending_migrations


def test_pending_migrations_returns_new_sql_files_in_order():
    files = ["002_alerts.sql", "README.md", "001_init.sql", "003_more.sql"]
    assert pending_migrations(files, {"001_init.sql"}) == ["002_alerts.sql", "003_more.sql"]


def test_pending_migrations_empty_when_all_applied():
    assert pending_migrations(["001_init.sql"], {"001_init.sql"}) == []


def test_migrations_dir_points_at_grants_db():
    assert (MIGRATIONS_DIR / "001_init.sql").is_file()
