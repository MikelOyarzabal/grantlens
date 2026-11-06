"""Ingestion worker entry point.

Placeholder for task 0.2: it only starts and waits. The BDNS download,
normalisation, embeddings and the APScheduler job come in tasks 1.2-1.5.
"""

import logging
import time

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("ingestion-worker")


def main() -> None:
    log.info("ingestion-worker started (no jobs scheduled yet)")
    while True:
        time.sleep(3600)


if __name__ == "__main__":
    main()
