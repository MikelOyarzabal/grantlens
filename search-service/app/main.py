import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.routes import health
from common.migrate import run_migrations

logging.basicConfig(level=logging.INFO)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create or update the grants-db tables before serving requests.
    run_migrations(os.environ["GRANTS_DB_URL"])
    yield


app = FastAPI(
    title="GrantLens search-service",
    version="0.1.0",
    description="Semantic search over Spanish public grants.",
    lifespan=lifespan,
)

app.include_router(health.router)
