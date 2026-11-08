"""Ingestion worker entry point.

For now it only applies the grants-db migrations and waits. The BDNS download,
normalisation, embeddings and the APScheduler job come in tasks 1.2-1.5.
"""

import logging
import os
import time

from common.migrate import run_migrations

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("ingestion-worker")


def main() -> None:
    run_migrations(os.environ["GRANTS_DB_URL"])
    log.info("ingestion-worker started (no jobs scheduled yet)")
    while True:
        time.sleep(3600)


if __name__ == "__main__":
    main()
