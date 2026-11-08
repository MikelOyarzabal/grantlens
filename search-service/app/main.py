from fastapi import FastAPI

from app.routes import health

app = FastAPI(
    title="GrantLens search-service",
    version="0.1.0",
    description="Semantic search over Spanish public grants.",
)

app.include_router(health.router)
